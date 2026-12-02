import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';
import { getAuthPool } from '@/lib/postgres/auth-pool';

const uuid = (v: unknown): v is string => typeof v === 'string' && isUuid(v);
const name = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.trim().length <= 200;
const color = (v: unknown): v is string => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v);
const invalid = () => NextResponse.json({ error: 'Invalid pipeline data' }, { status: 400 });
const missing = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

export async function GET(request: Request) {
  try {
    const ctx = await requirePostgresRole('viewer');
    const params = new URL(request.url).searchParams;
    const pipelineId = params.get('pipelineId');
    const contactId = params.get('contactId');
    if ((pipelineId !== null && !uuid(pipelineId)) || (contactId !== null && !uuid(contactId))) return invalid();
    const [deals, members] = await Promise.all([withTenantTransaction(ctx, async (client) => {
      const result = await client.query(
        `SELECT d.*, to_jsonb(c) AS contact, to_jsonb(s) AS stage
         FROM app.deals d
         JOIN app.pipeline_stages s ON (s.id, s.pipeline_id, s.account_id) = (d.stage_id, d.pipeline_id, d.account_id)
         LEFT JOIN app.contacts c ON (c.id, c.account_id) = (d.contact_id, d.account_id)
         WHERE ($1::uuid IS NULL OR d.pipeline_id = $1::uuid)
           AND ($2::uuid IS NULL OR d.contact_id = $2::uuid)
         ORDER BY d.created_at DESC, d.id`,
        [pipelineId, contactId]
      );
      return result.rows;
    }), getAuthPool().query<{ user_id: string; full_name: string | null }>(
      'SELECT user_id, full_name FROM app.list_account_members($1::uuid)', [ctx.userId]
    )]);
    const names = new Map(members.rows.map((member) => [member.user_id, member.full_name]));
    return NextResponse.json({ deals: deals.map((deal) => ({
      ...deal,
      value: Number(deal.value),
      assignee: deal.assigned_to && names.has(deal.assigned_to)
        ? { id: deal.assigned_to, user_id: deal.assigned_to, full_name: names.get(deal.assigned_to) }
        : null,
    })) });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') return invalid();
    const adminActions = ['savePipeline', 'deletePipeline', 'addStage', 'deleteStage'];
    const agentActions = ['createDeal', 'updateDeal', 'deleteDeal'];
    if (![...adminActions, ...agentActions].includes(body.action)) return invalid();
    const ctx = await requirePostgresRole(adminActions.includes(body.action) ? 'admin' : 'agent');
    const id = body.id;
    const pipelineId = body.pipelineId;

    if (body.action === 'savePipeline') {
      if (!uuid(id) || !name(body.name) || !Array.isArray(body.stages) || body.stages.length > 100) return invalid();
      const stages = body.stages as Record<string, unknown>[];
      if (!stages.every((s) => s && uuid(s.id) && name(s.name) && color(s.color)) ||
        new Set(stages.map((s) => s.id)).size !== stages.length) return invalid();
      const found = await withTenantTransaction(ctx, async (client) => {
        const updated = await client.query('UPDATE app.pipelines SET name = $1 WHERE id = $2::uuid RETURNING id', [body.name!.toString().trim(), id]);
        if (!updated.rowCount) return false;
        for (const [position, stage] of stages.entries()) {
          await client.query('UPDATE app.pipeline_stages SET name = $1, color = $2, position = $3 WHERE id = $4::uuid AND pipeline_id = $5::uuid', [(stage.name as string).trim(), stage.color, position, stage.id, id]);
        }
        return true;
      });
      return found ? NextResponse.json({ ok: true }) : missing();
    }

    if (body.action === 'addStage') {
      if (!uuid(pipelineId) || !name(body.name) || !color(body.color) || !Number.isSafeInteger(body.position) || (body.position as number) < 0 || (body.position as number) > 10000) return invalid();
      const result = await withTenantTransaction(ctx, (client) =>
        client.query(`INSERT INTO app.pipeline_stages (account_id, pipeline_id, name, color, position)
          SELECT $1::uuid, p.id, $3, $4, $5 FROM app.pipelines p WHERE p.id = $2::uuid RETURNING *`,
        [ctx.accountId, pipelineId, (body.name as string).trim(), body.color, body.position])
      );
      return result.rows[0] ? NextResponse.json({ stage: result.rows[0] }, { status: 201 }) : missing();
    }
    if (body.action === 'deletePipeline' || body.action === 'deleteStage' || body.action === 'deleteDeal') {
      if (!uuid(id)) return invalid();
      const table = body.action === 'deletePipeline' ? 'pipelines' : body.action === 'deleteStage' ? 'pipeline_stages' : 'deals';
      const result = await withTenantTransaction(ctx, (client) => client.query(`DELETE FROM app.${table} WHERE id = $1::uuid RETURNING id`, [id]));
      return result.rowCount ? NextResponse.json({ ok: true }) : missing();
    }

    if (body.action === 'updateDeal' && !uuid(id)) return invalid();
    const fields = body.fields;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return invalid();
    const f = fields as Record<string, unknown>;
    const allowed = ['title', 'value', 'currency', 'contact_id', 'pipeline_id', 'stage_id', 'assigned_to', 'notes', 'expected_close_date', 'status'];
    const keys = Object.keys(f);
    if (!keys.length || keys.some((key) => !allowed.includes(key))) return invalid();
    if (body.action === 'createDeal' && (!name(f.title) || !uuid(f.pipeline_id) || !uuid(f.stage_id) || !uuid(f.contact_id))) return invalid();
    if (
      ('title' in f && !name(f.title)) ||
      ('value' in f && (typeof f.value !== 'number' || !Number.isFinite(f.value))) ||
      ('currency' in f && (typeof f.currency !== 'string' || !/^[A-Z]{3}$/.test(f.currency))) ||
      (['contact_id', 'assigned_to'] as const).some((k) => k in f && f[k] !== null && !uuid(f[k])) ||
      (['pipeline_id', 'stage_id'] as const).some((k) => k in f && !uuid(f[k])) ||
      ('notes' in f && f.notes !== null && (typeof f.notes !== 'string' || f.notes.length > 10000)) ||
      ('expected_close_date' in f && f.expected_close_date !== null && (typeof f.expected_close_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(f.expected_close_date))) ||
      ('status' in f && !['open', 'won', 'lost'].includes(f.status as string))
    ) return invalid();
    const result = await withTenantTransaction(ctx, async (client) => {
      const values = keys.map((key) => key === 'title' ? (f[key] as string).trim() : f[key]);
      if (body.action === 'createDeal') {
        return client.query(
          `INSERT INTO app.deals (account_id, user_id, ${keys.join(', ')})
           VALUES ($1::uuid, $2::uuid, ${keys.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING *`,
          [ctx.accountId, ctx.userId, ...values]
        );
      }
      return client.query(
        `UPDATE app.deals SET ${keys.map((key, i) => `${key} = $${i + 1}`).join(', ')}
         WHERE id = $${keys.length + 1}::uuid RETURNING *`, [...values, id]
      );
    });
    return result.rows[0] ? NextResponse.json({ deal: result.rows[0] }, { status: body.action === 'createDeal' ? 201 : 200 }) : missing();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error &&
      ['23503', '23514', '22007', '22008'].includes(String(error.code))) {
      return NextResponse.json({ error: 'Invalid or in-use pipeline resource' }, { status: 409 });
    }
    return toErrorResponse(error);
  }
}

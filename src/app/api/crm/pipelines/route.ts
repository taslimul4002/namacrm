import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

interface StageInput {
  name: string;
  color: string;
}

function parseBody(value: unknown): {
  name: string;
  stages: StageInput[];
  seed: boolean;
} | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (
    typeof body.name !== 'string' ||
    !body.name.trim() ||
    body.name.trim().length > 200 ||
    !Array.isArray(body.stages) ||
    body.stages.length < 1 ||
    body.stages.length > 50 ||
    (body.seed !== undefined && typeof body.seed !== 'boolean')
  ) return null;

  const stages: StageInput[] = [];
  for (const raw of body.stages) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const stage = raw as Record<string, unknown>;
    if (
      typeof stage.name !== 'string' ||
      !stage.name.trim() ||
      stage.name.trim().length > 200 ||
      typeof stage.color !== 'string' ||
      !/^#[0-9a-f]{6}$/i.test(stage.color)
    ) return null;
    stages.push({ name: stage.name.trim(), color: stage.color });
  }
  return { name: body.name.trim(), stages, seed: body.seed === true };
}

export async function GET() {
  try {
    const ctx = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(ctx, async (client) => {
      const pipelines = await client.query(
        'SELECT * FROM app.pipelines ORDER BY created_at, id'
      );
      const stages = await client.query(
        'SELECT * FROM app.pipeline_stages ORDER BY position, id'
      );
      return { pipelines: pipelines.rows, stages: stages.rows };
    });
    return NextResponse.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requirePostgresRole('admin');
    const body = parseBody(await request.json().catch(() => null));
    if (!body) {
      return NextResponse.json({ error: 'Invalid pipeline data' }, { status: 400 });
    }

    const result = await withTenantTransaction(ctx, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `pipeline-seed:${ctx.accountId}`,
      ]);
      if (body.seed) {
        const existing = await client.query(
          'SELECT * FROM app.pipelines ORDER BY created_at, id LIMIT 1'
        );
        if (existing.rows.length) return { pipeline: existing.rows[0], created: false };
      }

      const inserted = await client.query(
        `INSERT INTO app.pipelines (account_id, user_id, name)
         VALUES ($1::uuid, $2::uuid, $3) RETURNING *`,
        [ctx.accountId, ctx.userId, body.name]
      );
      const pipeline = inserted.rows[0];
      for (const [position, stage] of body.stages.entries()) {
        await client.query(
          `INSERT INTO app.pipeline_stages (account_id, pipeline_id, name, color, position)
           VALUES ($1::uuid, $2::uuid, $3, $4, $5)`,
          [ctx.accountId, pipeline.id, stage.name, stage.color, position]
        );
      }
      return { pipeline, created: true };
    });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return toErrorResponse(error);
  }
}

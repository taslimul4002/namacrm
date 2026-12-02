import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('transitional dashboard RPC', () => {
  it('does not read legacy pipeline tables and keeps account-scoped non-pipeline reads', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase', 'migrations', '061_dashboard_without_pipeline.sql'), 'utf8');
    expect(sql).not.toMatch(/\b(?:from|join)\s+(?:public\.)?(?:deals|pipelines|pipeline_stages)\b/i);
    expect(sql).toMatch(/where p\.user_id = auth\.uid\(\)/i);
    expect(sql).toMatch(/from conversations[\s\S]+account_id = v_account/i);
    expect(sql).toMatch(/from broadcasts[\s\S]+account_id = v_account/i);
    expect(sql).toMatch(/grant execute on function public\.dashboard_overview_without_pipeline\(integer, text\) to authenticated/i);
  });
});

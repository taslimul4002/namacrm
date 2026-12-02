import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetchDeals: vi.fn() }));
vi.mock('@/lib/pipelines/api', () => ({ fetchDeals: mocks.fetchDeals }));

import { loadActivity } from './queries';

function legacyClient() {
  const from = vi.fn((table: string) => {
    const data = table === 'contacts'
      ? [{ id: 'contact', name: 'Ada', phone: '123', created_at: '2026-01-01T00:00:00Z' }]
      : [];
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: () => query,
      then: (resolve: (value: unknown) => void) => Promise.resolve({ data }).then(resolve),
    };
    return query;
  });
  return { from };
}

beforeEach(() => { mocks.fetchDeals.mockReset(); });

describe('dashboard activity', () => {
  it('uses PostgreSQL deals and retains non-pipeline legacy activity', async () => {
    mocks.fetchDeals.mockResolvedValue([{
      id: 'deal', title: 'Sale', created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-02T00:00:00Z', stage: { name: 'New' },
    }]);
    const db = legacyClient();
    const items = await loadActivity(db as never);
    expect(items.map((item) => item.kind)).toEqual(['deal', 'contact']);
    expect(db.from).not.toHaveBeenCalledWith('deals');
    expect(mocks.fetchDeals).toHaveBeenCalledOnce();
  });

  it('continues showing other activity when the pipeline API fails', async () => {
    mocks.fetchDeals.mockRejectedValue(new Error('unavailable'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const items = await loadActivity(legacyClient() as never);
      expect(items.map((item) => item.kind)).toEqual(['contact']);
    } finally {
      log.mockRestore();
    }
  });
});

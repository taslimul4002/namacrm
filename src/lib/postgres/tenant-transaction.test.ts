import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  query: vi.fn(),
  release: vi.fn(),
}));

vi.mock('./app-pool', () => ({
  getAppPool: () => ({ connect: mocks.connect }),
}));

const { withTenantTransaction } = await import('./tenant-transaction');

beforeEach(() => {
  mocks.connect.mockReset();
  mocks.query.mockReset();
  mocks.release.mockReset();
  mocks.query.mockResolvedValue({ rows: [] });
  mocks.connect.mockResolvedValue({
    query: mocks.query,
    release: mocks.release,
  });
});

describe('withTenantTransaction', () => {
  const identity = {
    userId: '00000000-0000-0000-0000-000000000001',
    accountId: '10000000-0000-0000-0000-000000000001',
  };

  it('sets tenant context on the checked-out connection before running queries', async () => {
    const operation = vi.fn(async () => 'result');

    await expect(withTenantTransaction(identity, operation)).resolves.toBe(
      'result'
    );

    expect(mocks.query.mock.calls).toEqual([
      ['BEGIN'],
      [
        'SELECT app.set_tenant_context($1::uuid, $2::uuid)',
        [identity.userId, identity.accountId],
      ],
      ['COMMIT'],
    ]);
    expect(operation).toHaveBeenCalledOnce();
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it('rolls back and rethrows when an operation fails', async () => {
    const failure = new Error('query failed');
    const operation = vi.fn(async () => {
      throw failure;
    });

    await expect(withTenantTransaction(identity, operation)).rejects.toBe(
      failure
    );
    expect(mocks.query.mock.calls.map(([sql]) => sql)).toEqual([
      'BEGIN',
      'SELECT app.set_tenant_context($1::uuid, $2::uuid)',
      'ROLLBACK',
    ]);
    expect(mocks.release).toHaveBeenCalledOnce();
  });
});

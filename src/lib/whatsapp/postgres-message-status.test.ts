import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ query: vi.fn(), transaction: vi.fn() }));
vi.mock('@/lib/postgres/worker-tenant-transaction', () => ({
  withWorkerTenantTransaction: mocks.transaction,
}));
import {
  applyPostgresMessageStatus,
  reconcilePostgresPendingStatuses,
} from './postgres-message-status';

const accountId = '10000000-0000-0000-0000-000000000001';
const messageId = '20000000-0000-0000-0000-000000000001';
const conversationId = '30000000-0000-0000-0000-000000000001';

beforeEach(() => {
  mocks.query.mockReset().mockResolvedValue({ rows: [] });
  mocks.transaction.mockReset().mockImplementation(
    async (_account, operation) => operation({ query: mocks.query }),
  );
});

describe('PostgreSQL message statuses', () => {
  it('advances only an eligible account-scoped message and retains failure details', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: messageId, conversation_id: conversationId, status: 'sent' }] })
      .mockResolvedValueOnce({ rows: [{ id: messageId, conversation_id: conversationId }] });
    const result = await applyPostgresMessageStatus(accountId, {
      wamid: 'wamid-1', status: 'failed',
      failure: { code: 123, title: 'failed', details: 'details' }, statusAt: null,
    });
    expect(result).toEqual([{ id: messageId, conversation_id: conversationId }]);
    expect(mocks.transaction).toHaveBeenCalledWith(accountId, expect.any(Function));
    expect(mocks.query.mock.calls[2][1]).toEqual([
      accountId, [messageId], 'failed', ['sending', 'sent'], 123, 'failed', 'details',
    ]);
  });

  it('parks early statuses under the same advisory lock used by reconciliation', async () => {
    await applyPostgresMessageStatus(accountId, {
      wamid: 'wamid-1', status: 'delivered', failure: null, statusAt: null,
    });
    expect(mocks.query.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
    expect(mocks.query.mock.calls[2][0]).toContain('INSERT INTO app.pending_message_statuses');
    expect(mocks.query.mock.calls[2][1]).toEqual([accountId, 'wamid-1', 'delivered', null, null, null, null]);
    expect(mocks.query.mock.calls[3][0]).toContain('24 hours');
  });

  it('does not regress a read message or store an invalid status', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: messageId, conversation_id: conversationId, status: 'read' }] });
    expect(await applyPostgresMessageStatus(accountId, {
      wamid: 'wamid-1', status: 'delivered', failure: null, statusAt: null,
    })).toEqual([]);
    expect(mocks.query).toHaveBeenCalledTimes(2);
    mocks.transaction.mockClear();
    expect(await applyPostgresMessageStatus(accountId, {
      wamid: 'wamid-1', status: 'unknown', failure: null, statusAt: null,
    })).toEqual([]);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('reconciles early statuses in order when an outbound row is inserted', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [
        { status: 'read', error_code: null, error_title: null, error_details: null },
        { status: 'delivered', error_code: null, error_title: null, error_details: null },
      ] })
      .mockResolvedValueOnce({ rows: [{ id: messageId, conversation_id: conversationId, status: 'sent' }] })
      .mockResolvedValueOnce({ rows: [{ id: messageId, conversation_id: conversationId }] })
      .mockResolvedValueOnce({ rows: [] });
    const result = await reconcilePostgresPendingStatuses(
      { query: mocks.query } as never, accountId, 'wamid-1',
    );
    expect(result).toEqual([{ id: messageId, conversation_id: conversationId }]);
    expect(mocks.query.mock.calls[3][1][2]).toBe('read');
    expect(mocks.query.mock.calls[4][0]).toContain('DELETE FROM app.pending_message_statuses');
  });
});

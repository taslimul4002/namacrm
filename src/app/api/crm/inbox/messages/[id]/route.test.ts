import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() => Response.json({ error: 'failed' }, { status: 500 })),
  withTenantTransaction: vi.fn(),
  query: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.requirePostgresRole,
  toErrorResponse: mocks.toErrorResponse,
}));
vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: mocks.withTenantTransaction,
}));

import { GET } from './route';

const context = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
};
const id = '20000000-0000-0000-0000-000000000001';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(context);
  mocks.withTenantTransaction.mockImplementation(async (_context, operation) =>
    operation({ query: mocks.query }),
  );
  mocks.query.mockResolvedValue({ rows: [] });
});

describe('live message lookup', () => {
  it('fetches a message and contact inside the authenticated tenant', async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [
        {
          id,
          conversation_id: '30000000-0000-0000-0000-000000000001',
          sender_type: 'customer',
          content_type: 'text',
          content_text: 'hello',
          created_at: '2026-01-01T12:00:00Z',
          contact_name: 'Contact',
          contact_wa_username: null,
          contact_phone: '+10000000000',
        },
      ],
    });

    const response = await GET(new Request('http://localhost'), {
      params: Promise.resolve({ id }),
    });

    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('m.account_id = $2::uuid'),
      [id, context.accountId],
    );
    await expect(response.json()).resolves.toMatchObject({
      message: { id, content_text: 'hello' },
      contact: { name: 'Contact', phone: '+10000000000' },
    });
  });

  it('hides inaccessible and malformed message IDs', async () => {
    const malformed = await GET(new Request('http://localhost'), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });
    expect(malformed.status).toBe(404);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();

    const missing = await GET(new Request('http://localhost'), {
      params: Promise.resolve({ id }),
    });
    expect(missing.status).toBe(404);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('m.account_id = $2::uuid'),
      [id, context.accountId],
    );
  });
});

import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  transaction: vi.fn(),
  query: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.role,
  toErrorResponse: () => Response.json({ error: 'failed' }, { status: 500 }),
}));
vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: mocks.transaction,
}));
import { PUT } from './route';

const contact = '20000000-0000-0000-0000-000000000001';
const field = '30000000-0000-0000-0000-000000000001';
const params = { params: Promise.resolve({ id: contact }) };
const request = (values: unknown) =>
  new Request('http://localhost', {
    method: 'PUT',
    body: JSON.stringify({ values }),
  });
beforeEach(() => {
  mocks.role
    .mockReset()
    .mockResolvedValue({ accountId: '10000000-0000-0000-0000-000000000001' });
  mocks.query.mockReset();
  mocks.transaction
    .mockReset()
    .mockImplementation((_ctx, fn) => fn({ query: mocks.query }));
});

it('rejects foreign or missing fields before writing any values', async () => {
  mocks.query
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ count: 0 }] });
  const response = await PUT(request({ [field]: 'x' }), params);
  expect(response.status).toBe(400);
  expect(mocks.role).toHaveBeenCalledWith('agent');
  expect(mocks.query).toHaveBeenCalledTimes(2);
});

it('deletes cleared values and trims nonempty values inside one transaction', async () => {
  const other = '30000000-0000-0000-0000-000000000002';
  mocks.query
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ count: 2 }] })
    .mockResolvedValue({ rowCount: 1 });
  const response = await PUT(
    request({ [field]: ' ', [other]: ' value ' }),
    params
  );
  expect(response.status).toBe(200);
  expect(mocks.query.mock.calls[2][0]).toContain(
    'DELETE FROM app.contact_custom_values'
  );
  expect(mocks.query.mock.calls[3][1][3]).toBe('value');
});

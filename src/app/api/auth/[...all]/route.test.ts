import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getAuthMock, handlerMock } = vi.hoisted(() => ({
  getAuthMock: vi.fn(),
  handlerMock: vi.fn(async () => Response.json({ ok: true })),
}));

vi.mock('better-auth/next-js', () => ({
  toNextJsHandler: () => ({ GET: handlerMock, POST: handlerMock }),
}));
vi.mock('@/lib/auth/server', () => ({ getAuth: getAuthMock }));

import { GET, POST } from './route';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Better Auth catch-all route', () => {
  it('blocks public email sign-up at the API boundary', async () => {
    const response = await POST(
      new Request('https://crm.example.com/api/auth/sign-up/email', {
        method: 'POST',
      })
    );

    expect(response.status).toBe(403);
    expect(handlerMock).not.toHaveBeenCalled();
    expect(getAuthMock).not.toHaveBeenCalled();
  });

  it('passes sign-in requests through to Better Auth', async () => {
    const response = await POST(
      new Request('https://crm.example.com/api/auth/sign-in/email', {
        method: 'POST',
      })
    );

    expect(response.status).toBe(200);
    expect(handlerMock).toHaveBeenCalledOnce();
    expect(getAuthMock).toHaveBeenCalledOnce();
  });

  it('does not block read-only requests to sign-up paths', async () => {
    const response = await GET(
      new Request('https://crm.example.com/api/auth/sign-up/email')
    );

    expect(response.status).toBe(200);
    expect(handlerMock).toHaveBeenCalledOnce();
  });
});

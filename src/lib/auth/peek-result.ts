export interface PeekOk {
  ok: true;
  account_name: string;
  role: 'admin' | 'agent' | 'viewer';
  email: string;
  expires_at: string;
}

export const PEEK_FAIL_REASONS = [
  'not_found',
  'used',
  'expired',
  'rate_limited',
  'server_error',
] as const;

export type PeekFailReason = (typeof PEEK_FAIL_REASONS)[number];

export interface PeekFail {
  ok: false;
  reason: PeekFailReason;
}

export type PeekResult = PeekOk | PeekFail;

export const RETRYABLE_PEEK_FAIL_REASONS: ReadonlySet<PeekFailReason> = new Set([
  'rate_limited',
  'server_error',
]);

function isPeekFailReason(value: unknown): value is PeekFailReason {
  return (
    typeof value === 'string' &&
    (PEEK_FAIL_REASONS as readonly string[]).includes(value)
  );
}

export function toPeekResult(status: number, body: unknown): PeekResult {
  if (status === 429) return { ok: false, reason: 'rate_limited' };
  if (typeof body === 'object' && body !== null) {
    const payload = body as Record<string, unknown>;
    if (
      payload.ok === true &&
      typeof payload.account_name === 'string' &&
      typeof payload.email === 'string' &&
      typeof payload.expires_at === 'string' &&
      (payload.role === 'admin' ||
        payload.role === 'agent' ||
        payload.role === 'viewer')
    ) {
      return {
        ok: true,
        account_name: payload.account_name,
        email: payload.email,
        role: payload.role,
        expires_at: payload.expires_at,
      };
    }
    if (payload.ok === false && isPeekFailReason(payload.reason)) {
      return { ok: false, reason: payload.reason };
    }
  }
  return { ok: false, reason: 'server_error' };
}

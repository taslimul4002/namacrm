import { getCanonicalAppUrl } from './mailer';

export function hasTrustedRequestOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;

  try {
    return new URL(origin).origin === getCanonicalAppUrl();
  } catch {
    return false;
  }
}

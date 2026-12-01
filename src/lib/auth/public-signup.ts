export function isPublicSignupRequest(request: Request): boolean {
  if (request.method.toUpperCase() !== 'POST') return false;

  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  return /(?:^|\/)sign-up(?:\/|$)/.test(path);
}

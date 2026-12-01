import { toNextJsHandler } from 'better-auth/next-js';

import { getAuth } from '@/lib/auth/server';
import { isPublicSignupRequest } from '@/lib/auth/public-signup';

export const runtime = 'nodejs';

let authHandlers: ReturnType<typeof toNextJsHandler> | undefined;

function getHandlers() {
  authHandlers ??= toNextJsHandler(getAuth());
  return authHandlers;
}

function signupBlocked(request: Request): Response | null {
  if (!isPublicSignupRequest(request)) return null;
  return Response.json(
    {
      error:
        'Public account registration is disabled. Ask an account admin for an invitation.',
    },
    { status: 403 }
  );
}

export async function GET(request: Request) {
  return getHandlers().GET(request);
}

export async function POST(request: Request) {
  const blocked = signupBlocked(request);
  if (blocked) return blocked;
  return getHandlers().POST(request);
}

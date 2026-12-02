import { NextResponse } from 'next/server';

import {
  getCurrentPostgresAccount,
  toErrorResponse,
} from '@/lib/auth/account';

export async function GET() {
  try {
    const ctx = await getCurrentPostgresAccount();
    return NextResponse.json(
      {
        user: ctx.user,
        accountId: ctx.accountId,
        role: ctx.role,
        account: ctx.account,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

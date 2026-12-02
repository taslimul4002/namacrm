import { NextResponse } from 'next/server';

import {
  ForbiddenError,
  requirePostgresRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { hasMinRole } from '@/lib/auth/roles';
import {
  deleteTenantMedia,
  getTenantMedia,
  MediaNotFoundError,
  mediaResponse,
  validMediaObjectId,
} from '@/lib/storage/media-store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  { params }: RouteContext
) {
  try {
    const context = await requirePostgresRole('viewer');
    const { id } = await params;
    if (!validMediaObjectId(id)) {
      return NextResponse.json({ error: 'Media object not found' }, { status: 404 });
    }
    const stored = await getTenantMedia(context, id);
    return mediaResponse(stored, request.headers.get('range'));
  } catch (error) {
    if (error instanceof MediaNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    return toErrorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  { params }: RouteContext
) {
  try {
    const context = await requirePostgresRole('viewer');
    const { id } = await params;
    if (!validMediaObjectId(id)) {
      return NextResponse.json({ error: 'Media object not found' }, { status: 404 });
    }

    const stored = await getTenantMedia(context, id);
    if (
      stored.metadata.created_by_user_id !== context.userId &&
      !hasMinRole(context.role, 'admin')
    ) {
      throw new ForbiddenError();
    }
    const deleted = await deleteTenantMedia(context, id);
    if (!deleted) {
      return NextResponse.json({ error: 'Media object not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof MediaNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    return toErrorResponse(error);
  }
}

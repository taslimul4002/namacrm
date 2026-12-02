import { NextResponse } from 'next/server';

import {
  getSignedMetaMedia,
  MediaNotFoundError,
  mediaResponse,
} from '@/lib/storage/media-store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ token: string }>;
}

export async function GET(request: Request, { params }: RouteContext) {
  try {
    const { token } = await params;
    const stored = await getSignedMetaMedia(token);
    return mediaResponse(stored, request.headers.get('range'));
  } catch (error) {
    if (error instanceof MediaNotFoundError) {
      return NextResponse.json({ error: 'Media object not found' }, { status: 404 });
    }
    console.error('[media-external] failed to serve signed Meta media', {
      name: error instanceof Error ? error.name : 'UnknownError',
    });
    return NextResponse.json({ error: 'Media object unavailable' }, { status: 500 });
  }
}

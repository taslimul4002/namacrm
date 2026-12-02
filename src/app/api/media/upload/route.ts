import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { storeTenantMedia } from '@/lib/storage/media-store';
import {
  isUserUploadCategory,
  InvalidMediaError,
  MAX_MEDIA_BYTES,
  type UserUploadCategory,
} from '@/lib/storage/media-policy';
import { mediaObjectUrl } from '@/lib/storage/media-reference';
import {
  readCappedBody,
  BodyTooLargeError,
} from '@/lib/storage/media-upload-body';

export const runtime = 'nodejs';

const REQUIRED_ROLE: Record<UserUploadCategory, 'viewer' | 'agent' | 'admin'> = {
  avatar: 'viewer',
  chat: 'agent',
  flow: 'admin',
  template: 'admin',
};

function isMediaCategory(value: FormDataEntryValue | null): value is UserUploadCategory {
  return typeof value === 'string' && isUserUploadCategory(value);
}

export async function POST(request: Request) {
  try {
    const maxRequestBytes = MAX_MEDIA_BYTES + 512 * 1024;
    const declaredLength = Number(request.headers.get('content-length'));
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > maxRequestBytes
    ) {
      return NextResponse.json({ error: 'File is too large' }, { status: 413 });
    }

    let body: Uint8Array;
    try {
      body = await readCappedBody(request.body, maxRequestBytes);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        return NextResponse.json({ error: 'File is too large' }, { status: 413 });
      }
      return toErrorResponse(error);
    }

    let form: FormData;
    try {
      const requestBody = new Uint8Array(body.byteLength);
      requestBody.set(body);
      form = await new Request(request.url, {
        method: 'POST',
        headers: request.headers,
        body: requestBody.buffer,
      }).formData();
    } catch {
      return NextResponse.json({ error: 'Invalid multipart upload' }, { status: 400 });
    }

    const categoryValue = form.get('category');
    const file = form.get('file');
    if (!isMediaCategory(categoryValue) || !(file instanceof File)) {
      return NextResponse.json(
        { error: 'A supported category and file are required' },
        { status: 400 }
      );
    }

    const context = await requirePostgresRole(REQUIRED_ROLE[categoryValue]);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const stored = await storeTenantMedia(context, {
      category: categoryValue,
      originalName: file.name,
      contentType: file.type,
      bytes,
    });

    return NextResponse.json(
      {
        id: stored.id,
        mediaRef: stored.mediaRef,
        url: mediaObjectUrl(stored.mediaRef),
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof InvalidMediaError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return toErrorResponse(error);
  }
}

import { describe, expect, it } from 'vitest';

import { POST } from './route';
import { MAX_MEDIA_BYTES } from '@/lib/storage/media-policy';

describe('POST /api/media/upload', () => {
  it('rejects a declared oversized body before parsing it', async () => {
    const request = new Request('http://localhost/api/media/upload', {
      method: 'POST',
      headers: {
        'content-length': String(MAX_MEDIA_BYTES + 512 * 1024 + 1),
      },
    });

    const response = await POST(request);

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: 'File is too large' });
  });

  it('rejects a non-multipart request body', async () => {
    const request = new Request('http://localhost/api/media/upload', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ category: 'avatar' }),
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid multipart upload',
    });
  });
});

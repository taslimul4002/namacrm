import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { mediaResponse, type StoredMedia } from './media-store';

let directory: string;
let stored: StoredMedia;

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'wacrm-media-response-'));
  const filePath = path.join(directory, 'object');
  await writeFile(filePath, Buffer.from('0123456789'));
  stored = {
    metadata: {
      id: '20000000-0000-0000-0000-000000000001',
      account_id: '10000000-0000-0000-0000-000000000001',
      created_by_user_id: '00000000-0000-0000-0000-000000000001',
      category: 'chat',
      storage_path:
        '10000000-0000-0000-0000-000000000001/20000000-0000-0000-0000-000000000001',
      original_name: '..\\private.pdf',
      content_type: 'application/pdf',
      byte_size: 10,
      created_at: new Date().toISOString(),
    },
    filePath,
    byteSize: 10,
  };
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('mediaResponse', () => {
  it('streams a requested byte range with safe headers', async () => {
    const response = mediaResponse(stored, 'bytes=2-5');

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-disposition')).toContain('private.pdf');
    await expect(response.text()).resolves.toBe('2345');
  });

  it('supports suffix ranges and rejects unsatisfiable ranges', async () => {
    const suffix = mediaResponse(stored, 'bytes=-3');
    expect(suffix.status).toBe(206);
    await expect(suffix.text()).resolves.toBe('789');

    const invalid = mediaResponse(stored, 'bytes=10-11');
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toBe('bytes */10');
  });

  it('returns metadata without a body for HEAD requests', () => {
    const response = mediaResponse(stored, null, true);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe('10');
    expect(response.body).toBeNull();
  });
});

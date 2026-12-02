import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, realpath, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { PoolClient } from 'pg';

import type { PostgresAccountContext } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';
import { withWorkerTenantTransaction } from '@/lib/postgres/worker-tenant-transaction';
import {
  InvalidMediaError,
  safeOriginalName,
  validateMediaUpload,
  type MediaCategory,
} from './media-policy';
import { mediaObjectReference } from './media-reference';

const META_ACCESS_TTL_SECONDS = 5 * 60;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class MediaNotFoundError extends Error {
  readonly status = 404;

  constructor() {
    super('Media object not found');
  }
}

export interface MediaObject {
  id: string;
  account_id: string;
  created_by_user_id: string;
  category: MediaCategory;
  storage_path: string;
  original_name: string;
  content_type: string;
  byte_size: number | string;
  created_at: string;
}

export interface StoredMedia {
  metadata: MediaObject;
  filePath: string;
  byteSize: number;
}

interface SaveMediaInput {
  category: MediaCategory;
  originalName: string;
  contentType: string;
  bytes: Uint8Array;
  sourceKey?: string;
}

function isWithin(parent: string, candidate: string): boolean {
  const relativePath = path.relative(parent, candidate);
  return (
    relativePath === '' ||
    (!relativePath.startsWith(`..${path.sep}`) &&
      relativePath !== '..' &&
      !path.isAbsolute(relativePath))
  );
}

async function getStorageRoot(): Promise<string> {
  const configured = process.env.MEDIA_STORAGE_ROOT?.trim();
  if (!configured || !path.isAbsolute(configured)) {
    throw new Error('MEDIA_STORAGE_ROOT must be an absolute persistent directory');
  }

  const root = path.resolve(configured);
  if (isWithin(process.cwd(), root)) {
    throw new Error('MEDIA_STORAGE_ROOT must be outside the application directory');
  }
  if (path.parse(root).root === root) {
    throw new Error('MEDIA_STORAGE_ROOT cannot be a filesystem root');
  }

  await mkdir(root, { recursive: true, mode: 0o700 });
  const resolvedRoot = await realpath(root);
  if (isWithin(process.cwd(), resolvedRoot)) {
    throw new Error('MEDIA_STORAGE_ROOT must be outside the application directory');
  }
  return resolvedRoot;
}

async function resolveStoragePath(
  accountId: string,
  objectId: string,
  storedPath?: string
): Promise<string> {
  if (!UUID_PATTERN.test(accountId) || !UUID_PATTERN.test(objectId)) {
    throw new Error('Invalid media storage identity');
  }
  const expected = `${accountId}/${objectId}`;
  if (storedPath !== undefined && storedPath !== expected) {
    throw new Error('Media metadata contains an unsafe storage path');
  }

  const root = await getStorageRoot();
  const accountDirectory = path.resolve(root, accountId);
  if (!isWithin(root, accountDirectory) || accountDirectory === root) {
    throw new Error('Media account directory escaped storage root');
  }

  await mkdir(accountDirectory, { recursive: true, mode: 0o700 });
  const realAccountDirectory = await realpath(accountDirectory);
  if (!isWithin(root, realAccountDirectory)) {
    throw new Error('Media account directory escaped storage root');
  }

  const objectPath = path.resolve(realAccountDirectory, objectId);
  if (!isWithin(realAccountDirectory, objectPath) || objectPath === realAccountDirectory) {
    throw new Error('Media object path escaped account directory');
  }
  return objectPath;
}

async function writeObject(
  accountId: string,
  objectId: string,
  bytes: Uint8Array
): Promise<string> {
  const objectPath = await resolveStoragePath(accountId, objectId);
  await writeFile(objectPath, bytes, { flag: 'wx', mode: 0o600 });
  return objectPath;
}

async function insertObjectMetadata(
  client: PoolClient,
  input: SaveMediaInput & {
    id: string;
    accountId: string;
    userId?: string;
  }
): Promise<{ metadata: MediaObject; inserted: boolean }> {
  const storagePath = `${input.accountId}/${input.id}`;
  const originalName = safeOriginalName(input.originalName);
  const insert = input.userId
    ? await client.query<MediaObject>(
        `INSERT INTO app.media_objects
          (id, account_id, created_by_user_id, category, storage_path,
           original_name, content_type, byte_size, source_key)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (account_id, source_key) WHERE source_key IS NOT NULL
         DO NOTHING
         RETURNING *`,
        [
          input.id,
          input.accountId,
          input.userId,
          input.category,
          storagePath,
          originalName,
          input.contentType,
          input.bytes.byteLength,
          input.sourceKey ?? null,
        ]
      )
    : await client.query<MediaObject>(
        `INSERT INTO app.media_objects
          (id, account_id, created_by_user_id, category, storage_path,
           original_name, content_type, byte_size, source_key)
         VALUES ($1::uuid, $2::uuid, app.current_user_id(), $3, $4, $5, $6, $7, $8)
         ON CONFLICT (account_id, source_key) WHERE source_key IS NOT NULL
         DO NOTHING
         RETURNING *`,
        [
          input.id,
          input.accountId,
          input.category,
          storagePath,
          originalName,
          input.contentType,
          input.bytes.byteLength,
          input.sourceKey ?? null,
        ]
      );
  const inserted = insert.rows[0];
  if (inserted) return { metadata: inserted, inserted: true };
  if (!input.sourceKey) {
    throw new Error('Media metadata insert returned no row');
  }

  const existing = await client.query<MediaObject>(
    `SELECT id, account_id, created_by_user_id, category, storage_path,
       original_name, content_type, byte_size, created_at
     FROM app.media_objects
     WHERE account_id = $1::uuid AND source_key = $2`,
    [input.accountId, input.sourceKey]
  );
  const row = existing.rows[0];
  if (!row) throw new Error('Idempotent media insert returned no existing row');
  return { metadata: row, inserted: false };
}

async function persistMedia(
  accountId: string,
  userId: string | undefined,
  input: SaveMediaInput,
  transaction: <T>(operation: (client: PoolClient) => Promise<T>) => Promise<T>
): Promise<{ id: string; mediaRef: string; metadata: MediaObject }> {
  const contentType = validateMediaUpload(
    input.category,
    input.contentType,
    input.bytes.byteLength
  );
  const id = randomUUID();
  const normalizedInput = { ...input, contentType };
  const filePath = await writeObject(accountId, id, normalizedInput.bytes);

  try {
    const saved = await transaction((client) =>
      insertObjectMetadata(client, {
        ...normalizedInput,
        id,
        accountId,
        userId,
      })
    );
    if (!saved.inserted) {
      try {
        await unlink(filePath);
      } catch (cleanupError) {
        console.error('[media-store] duplicate object cleanup failed', {
          objectId: id,
          name:
            cleanupError instanceof Error
              ? cleanupError.name
              : 'UnknownError',
        });
      }
    }
    return {
      id: saved.metadata.id,
      mediaRef: mediaObjectReference(saved.metadata.id),
      metadata: saved.metadata,
    };
  } catch (error) {
    try {
      await unlink(filePath);
    } catch (cleanupError) {
      console.error('[media-store] orphan cleanup failed after metadata insert', {
        objectId: id,
        name: cleanupError instanceof Error ? cleanupError.name : 'UnknownError',
      });
    }
    throw error;
  }
}

export async function storeTenantMedia(
  context: PostgresAccountContext,
  input: SaveMediaInput
): Promise<{ id: string; mediaRef: string; metadata: MediaObject }> {
  return persistMedia(context.accountId, context.userId, input, (operation) =>
    withTenantTransaction(context, operation)
  );
}

export async function storeWorkerMedia(
  accountId: string,
  input: SaveMediaInput
): Promise<{ id: string; mediaRef: string; metadata: MediaObject }> {
  return persistMedia(accountId, undefined, input, (operation) =>
    withWorkerTenantTransaction(accountId, operation)
  );
}

async function selectMediaObject(
  client: PoolClient,
  accountId: string,
  objectId: string
): Promise<MediaObject> {
  const result = await client.query<MediaObject>(
    `SELECT id, account_id, created_by_user_id, category, storage_path,
       original_name, content_type, byte_size, created_at
     FROM app.media_objects
     WHERE id = $1::uuid AND account_id = $2::uuid`,
    [objectId, accountId]
  );
  const row = result.rows[0];
  if (!row) throw new MediaNotFoundError();
  return row;
}

async function makeStoredMedia(
  metadata: MediaObject
): Promise<StoredMedia> {
  const byteSize = Number(metadata.byte_size);
  if (!Number.isSafeInteger(byteSize) || byteSize < 1) {
    throw new Error('Media metadata contains an invalid byte size');
  }
  const filePath = await resolveStoragePath(
    metadata.account_id,
    metadata.id,
    metadata.storage_path
  );
  const details = await lstat(filePath);
  if (!details.isFile() || details.size !== byteSize) {
    throw new Error('Stored media does not match its database metadata');
  }
  return { metadata, filePath, byteSize };
}

export async function getTenantMedia(
  context: PostgresAccountContext,
  objectId: string
): Promise<StoredMedia> {
  const metadata = await withTenantTransaction(context, (client) =>
    selectMediaObject(client, context.accountId, objectId)
  );
  return makeStoredMedia(metadata);
}

export async function getWorkerMedia(
  accountId: string,
  objectId: string
): Promise<StoredMedia> {
  const metadata = await withWorkerTenantTransaction(accountId, (client) =>
    selectMediaObject(client, accountId, objectId)
  );
  return makeStoredMedia(metadata);
}

export async function deleteTenantMedia(
  context: PostgresAccountContext,
  objectId: string
): Promise<boolean> {
  const result = await withTenantTransaction(context, (client) =>
    client.query<MediaObject>(
      `DELETE FROM app.media_objects
       WHERE id = $1::uuid AND account_id = $2::uuid
       RETURNING id, account_id, storage_path, byte_size, category,
         created_by_user_id, original_name, content_type, created_at`,
      [objectId, context.accountId]
    )
  );
  const metadata = result.rows[0];
  if (!metadata) return false;

  const filePath = await resolveStoragePath(
    metadata.account_id,
    metadata.id,
    metadata.storage_path
  );
  try {
    await unlink(filePath);
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
      console.error('[media-store] object deletion failed', {
        objectId,
        name: error instanceof Error ? error.name : 'UnknownError',
      });
      throw error;
    }
  }
  return true;
}

interface MetaAccessPayload {
  objectId: string;
  accountId: string;
  expiresAt: number;
}

function signingSecret(): string {
  const secret = process.env.STORAGE_SIGNING_SECRET?.trim();
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error('STORAGE_SIGNING_SECRET must contain at least 32 bytes');
  }
  return secret;
}

function canonicalOrigin(): string {
  const configured =
    process.env.BETTER_AUTH_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!configured) {
    throw new Error('BETTER_AUTH_URL or NEXT_PUBLIC_SITE_URL is required for Meta media access');
  }

  const url = new URL(configured);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (
    (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('The configured site URL must be a canonical HTTPS origin');
  }
  return url.origin;
}

function signPayload(encodedPayload: string): string {
  return createHmac('sha256', signingSecret())
    .update(encodedPayload)
    .digest('base64url');
}

function decodeMetaAccessToken(token: string): MetaAccessPayload {
  const [encodedPayload, signature, extra] = token.split('.');
  if (!encodedPayload || !signature || extra !== undefined) {
    throw new MediaNotFoundError();
  }

  const expected = Buffer.from(signPayload(encodedPayload));
  const received = Buffer.from(signature);
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    throw new MediaNotFoundError();
  }

  let payload: MetaAccessPayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as MetaAccessPayload;
  } catch {
    throw new MediaNotFoundError();
  }
  const now = Math.floor(Date.now() / 1000);
  if (
    !UUID_PATTERN.test(payload.objectId) ||
    !UUID_PATTERN.test(payload.accountId) ||
    !Number.isSafeInteger(payload.expiresAt) ||
    payload.expiresAt <= now ||
    payload.expiresAt > now + META_ACCESS_TTL_SECONDS
  ) {
    throw new MediaNotFoundError();
  }
  return payload;
}

export async function createMetaMediaUrl(
  accountId: string,
  mediaRef: string
): Promise<string> {
  const match = /^wacrm-media:\/\/([0-9a-f-]{36})$/i.exec(mediaRef);
  if (!match || !UUID_PATTERN.test(match[1])) {
    throw new InvalidMediaError('Media reference is invalid');
  }
  const objectId = match[1];
  const stored = await getWorkerMedia(accountId, objectId);
  if (stored.metadata.category === 'avatar') {
    throw new InvalidMediaError('Avatar files cannot be sent as WhatsApp media');
  }

  const payload: MetaAccessPayload = {
    objectId,
    accountId,
    expiresAt: Math.floor(Date.now() / 1000) + META_ACCESS_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const token = `${encoded}.${signPayload(encoded)}`;
  return `${canonicalOrigin()}/api/media/external/${token}`;
}

export async function getSignedMetaMedia(
  token: string
): Promise<StoredMedia> {
  const payload = decodeMetaAccessToken(token);
  const stored = await getWorkerMedia(payload.accountId, payload.objectId);
  if (stored.metadata.category === 'avatar') throw new MediaNotFoundError();
  return stored;
}

export function mediaResponse(
  stored: StoredMedia,
  rangeHeader: string | null,
  headOnly = false
): Response {
  let start = 0;
  let end = stored.byteSize - 1;
  let status = 200;

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${stored.byteSize}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, no-store',
        },
      });
    }

    if (!match[1]) {
      const suffixLength = Number(match[2]);
      if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${stored.byteSize}` },
        });
      }
      start = Math.max(0, stored.byteSize - suffixLength);
    } else {
      start = Number(match[1]);
      end = match[2] ? Number(match[2]) : stored.byteSize - 1;
    }

    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      start >= stored.byteSize
    ) {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${stored.byteSize}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, no-store',
        },
      });
    }
    end = Math.min(end, stored.byteSize - 1);
    status = 206;
  }

  const filename = safeOriginalName(stored.metadata.original_name);
  const inline =
    stored.metadata.content_type.startsWith('image/') ||
    stored.metadata.content_type.startsWith('video/') ||
    stored.metadata.content_type.startsWith('audio/') ||
    stored.metadata.content_type === 'application/pdf';
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Length': String(end - start + 1),
    'Content-Type': stored.metadata.content_type,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename.replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'X-Content-Type-Options': 'nosniff',
  });
  if (status === 206) {
    headers.set(
      'Content-Range',
      `bytes ${start}-${end}/${stored.byteSize}`
    );
  }

  const body = headOnly
    ? null
    : (Readable.toWeb(createReadStream(stored.filePath, { start, end })) as unknown as BodyInit);
  return new Response(body, { status, headers });
}

export function validMediaObjectId(id: string): boolean {
  return UUID_PATTERN.test(id);
}

export { InvalidMediaError };

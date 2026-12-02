export const MAX_MEDIA_BYTES = 16 * 1024 * 1024;
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export type MediaCategory = 'avatar' | 'chat' | 'flow' | 'template' | 'inbound';
export type UserUploadCategory = Exclude<MediaCategory, 'inbound'>;

const avatarTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const imageTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const videoTypes = new Set([
  'video/mp4',
  'video/3gpp',
  'video/3gp',
  'video/quicktime',
]);
const documentTypes = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
]);
const audioTypes = new Set([
  'audio/ogg',
  'audio/mpeg',
  'audio/aac',
  'audio/mp4',
  'audio/amr',
  'audio/opus',
]);

const inboundTypes = new Set([
  ...imageTypes,
  ...videoTypes,
  ...documentTypes,
  ...audioTypes,
  'application/octet-stream',
]);

export class InvalidMediaError extends Error {
  readonly status = 400;
}

export function isUserUploadCategory(value: unknown): value is UserUploadCategory {
  return value === 'avatar' || value === 'chat' || value === 'flow' || value === 'template';
}

export function normalizeContentType(value: string): string {
  return value.split(';', 1)[0].trim().toLowerCase();
}

export function validateMediaUpload(
  category: MediaCategory,
  contentTypeValue: string,
  byteSize: number
): string {
  const contentType = normalizeContentType(contentTypeValue);
  const maxBytes = category === 'avatar' ? MAX_AVATAR_BYTES : MAX_MEDIA_BYTES;

  if (!Number.isSafeInteger(byteSize) || byteSize < 1 || byteSize > maxBytes) {
    throw new InvalidMediaError(`File must be between 1 byte and ${maxBytes} bytes`);
  }

  const allowed =
    category === 'avatar'
      ? avatarTypes
      : category === 'inbound'
        ? inboundTypes
        : category === 'flow' || category === 'template'
          ? new Set([...imageTypes, ...videoTypes, ...documentTypes])
          : new Set([...imageTypes, ...videoTypes, ...documentTypes, ...audioTypes]);

  if (!allowed.has(contentType)) {
    throw new InvalidMediaError(`Unsupported media type: ${contentType || 'unknown'}`);
  }
  if (
    (category === 'chat' || category === 'flow' || category === 'template') &&
    contentType.startsWith('image/') &&
    byteSize > 5 * 1024 * 1024
  ) {
    throw new InvalidMediaError('Image files cannot exceed 5242880 bytes');
  }

  return contentType;
}

export function safeOriginalName(value: string): string {
  const baseName = value.split(/[\\/]/).pop() ?? '';
  const safe = baseName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .trim()
    .slice(0, 200);
  return safe || 'file';
}

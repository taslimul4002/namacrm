const MEDIA_REFERENCE_PREFIX = 'wacrm-media://';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function mediaObjectReference(id: string): string {
  if (!UUID_PATTERN.test(id)) throw new Error('Invalid media object id');
  return `${MEDIA_REFERENCE_PREFIX}${id}`;
}

export function mediaObjectIdFromReference(value: string): string | null {
  if (!value.startsWith(MEDIA_REFERENCE_PREFIX)) return null;
  const id = value.slice(MEDIA_REFERENCE_PREFIX.length);
  return UUID_PATTERN.test(id) ? id : null;
}

export function mediaObjectUrl(value: string | null | undefined): string {
  if (!value) return '';
  const id = mediaObjectIdFromReference(value);
  return id ? `/api/media/objects/${id}` : value;
}

export function isMediaObjectReference(value: string): boolean {
  return mediaObjectIdFromReference(value) !== null;
}

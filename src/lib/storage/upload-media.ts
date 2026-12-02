import { getT } from "@/lib/i18n/translate";
import { MAX_MEDIA_BYTES } from "./media-policy";

const t = getT("LibErrors");

const UPLOAD_CATEGORY_BY_BUCKET = {
  avatars: "avatar",
  "chat-media": "chat",
  "flow-media": "flow",
  "template-media": "template",
} as const;

export const MEDIA_MAX_BYTES = MAX_MEDIA_BYTES;

/**
 * Per-kind upload ceilings that mirror Meta's WhatsApp Cloud API caps so
 * a file that storage would accept (≤16 MB) but Meta would reject is
 * caught client-side BEFORE upload — otherwise it lands in storage as an
 * orphan and the send fails with a confusing 400. Images are Meta's
 * tightest cap at 5 MB; documents are held at the 16 MB storage limit
 * (Meta allows 100 MB, but storage — and shared-hosting upload UX —
 * caps lower).
 */
export const MEDIA_MAX_BYTES_BY_KIND = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 16 * 1024 * 1024,
} as const;

export interface UploadAccountMediaResult {
  /** Durable opaque reference. Resolve a short-lived Meta URL only at send time. */
  mediaRef: string;
  /** Opaque object id used for authorized deletion. */
  path: string;
}

/**
 * Upload a file through the authenticated PostgreSQL-backed media API.
 * The server derives the account and object path; callers never choose either.
 */
export async function uploadAccountMedia(
  bucket: string,
  file: File,
): Promise<UploadAccountMediaResult> {
  const category = UPLOAD_CATEGORY_BY_BUCKET[
    bucket as keyof typeof UPLOAD_CATEGORY_BY_BUCKET
  ];
  if (!category) throw new Error(t("upload.failed"));

  const form = new FormData();
  form.set("category", category);
  form.set("file", file);
  const response = await fetch("/api/media/upload", {
    method: "POST",
    body: form,
  });
  const body = (await response.json().catch(() => null)) as
    | { id?: string; mediaRef?: string; error?: string }
    | null;
  if (!response.ok || !body?.id || !body.mediaRef) {
    throw new Error(body?.error || t("upload.failed"));
  }
  return { mediaRef: body.mediaRef, path: body.id };
}

/**
 * Delete a staged object. The server verifies tenant ownership and uploader
 * privileges before unlinking the file and deleting its metadata.
 */
export async function deleteAccountMedia(
  _bucket: string,
  path: string,
): Promise<void> {
  const response = await fetch(`/api/media/objects/${encodeURIComponent(path)}`, {
    method: "DELETE",
  });
  if (response.ok) return;
  const body = (await response.json().catch(() => null)) as
    | { error?: string }
    | null;
  throw new Error(body?.error || t("upload.failed"));
}

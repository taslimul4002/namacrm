import { uploadResumableMedia } from '@/lib/whatsapp/meta-api'
import { MEDIA_HEADER_SPECS, isMediaHeaderKind } from '@/lib/whatsapp/media-header-types'
import type { TemplatePayload } from '@/lib/whatsapp/template-validators'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { getT } from '@/lib/i18n/translate'
import { getWorkerMedia } from '@/lib/storage/media-store'
import { mediaObjectIdFromReference } from '@/lib/storage/media-reference'
import { readFile } from 'node:fs/promises'

/**
 * Meta requires an `example.header_handle` (from the Resumable Upload
 * API) to create/edit a template with a media header — IMAGE, VIDEO or
 * DOCUMENT alike. A plain public URL is not accepted at creation time
 * and fails with "Invalid parameter" (#230 for images, #562 for the
 * other two). This helper turns the template's `header_media_url`
 * (whether the user uploaded a file or pasted a link) into a handle and
 * writes it onto the payload, so both the upload path and the legacy URL
 * path actually succeed.
 *
 * No-op unless the header is a media header that has a URL but no handle
 * yet. Accepted formats and size ceilings per kind live in
 * `media-header-types.ts` and mirror Meta's Cloud API media reference.
 */

const t = getT('Validation.templates')

// One message for the SSRF-guard refusal and a genuinely unreachable
// host, across all three media kinds — see the guard comment below.
const unreachableMessage = () => t('headerUrlUnreachable')

export async function ensureMediaHeaderHandle(
  payload: TemplatePayload,
  accessToken: string,
  accountId?: string,
): Promise<void> {
  const kind = payload.header_type
  if (!isMediaHeaderKind(kind)) return
  if (payload.header_handle) return // already have one
  if (!payload.header_media_url) return // validator already requires url-or-handle

  const spec = MEDIA_HEADER_SPECS[kind]

  const appId = process.env.META_APP_ID
  if (!appId) {
    throw new Error(t('metaAppIdRequired'))
  }

  const internalObjectId = mediaObjectIdFromReference(payload.header_media_url)
  let contentType: string
  let bytes: Uint8Array

  if (internalObjectId) {
    if (!accountId) {
      throw new Error('Account context is required for stored template media')
    }
    const stored = await getWorkerMedia(accountId, internalObjectId)
    if (stored.metadata.category === 'avatar' || stored.metadata.category === 'inbound') {
      throw new Error(t('headerUrlUnreachable'))
    }
    contentType = stored.metadata.content_type
    bytes = new Uint8Array(await readFile(stored.filePath))
  } else {
    // Caller-supplied URLs are still guarded before server-side fetches.
    // Internal object references above are read by opaque ID and never
    // resolved through an arbitrary URL.
    if (!(await isDeliverableUrl(payload.header_media_url))) {
      throw new Error(unreachableMessage())
    }

    let res: Response
    try {
      res = await fetch(payload.header_media_url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      throw new Error(unreachableMessage())
    }
    if (!res.ok) {
      throw new Error(t('headerUrlStatus', { kind, status: res.status }))
    }
    contentType = (res.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase()
    bytes = new Uint8Array(await res.arrayBuffer())
  }

  if (contentType && !spec.mimeTypes.includes(contentType)) {
    throw new Error(t('headerWrongType', { kind, formats: spec.formats, contentType }))
  }

  if (bytes.byteLength === 0) {
    throw new Error(t('headerEmpty', { kind }))
  }
  if (bytes.byteLength > spec.maxBytes) {
    throw new Error(
      t('headerTooLarge', {
        kind,
        size: (bytes.byteLength / 1024 / 1024).toFixed(1),
        max: spec.maxBytes / 1024 / 1024,
      }),
    )
  }

  // A sample served without a Content-Type is assumed to be the kind's
  // most common format (JPEG / MP4 / PDF).
  const mimeType = spec.mimeTypes.includes(contentType) ? contentType : spec.mimeTypes[0]
  const fileName = `header.${spec.extensions[mimeType]}`

  const { handle } = await uploadResumableMedia({
    appId,
    accessToken,
    fileName,
    mimeType,
    bytes,
  })
  payload.header_handle = handle
}

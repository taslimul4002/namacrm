import { describe, expect, it } from 'vitest';

import {
  InvalidMediaError,
  safeOriginalName,
  validateMediaUpload,
} from './media-policy';
import {
  isMediaObjectReference,
  mediaObjectIdFromReference,
  mediaObjectReference,
  mediaObjectUrl,
} from './media-reference';

const MEDIA_ID = '10000000-0000-0000-0000-000000000001';

describe('media object references', () => {
  it('keeps an opaque object id as the durable reference and maps it to an authenticated URL', () => {
    const reference = mediaObjectReference(MEDIA_ID);
    expect(reference).toBe(`wacrm-media://${MEDIA_ID}`);
    expect(mediaObjectIdFromReference(reference)).toBe(MEDIA_ID);
    expect(mediaObjectUrl(reference)).toBe(`/api/media/objects/${MEDIA_ID}`);
    expect(isMediaObjectReference(reference)).toBe(true);
  });

  it('does not interpret malformed identifiers as internal references', () => {
    expect(mediaObjectIdFromReference('wacrm-media://not-an-id')).toBeNull();
    expect(mediaObjectUrl('https://cdn.example/image.png')).toBe(
      'https://cdn.example/image.png'
    );
  });
});

describe('media upload policy', () => {
  it('normalizes MIME parameters and allows the documented chat types', () => {
    expect(validateMediaUpload('chat', 'audio/ogg; codecs=opus', 100)).toBe(
      'audio/ogg'
    );
  });

  it('rejects unsupported types, empty files, and images over Meta limit', () => {
    expect(() => validateMediaUpload('chat', 'text/html', 10)).toThrow(
      InvalidMediaError
    );
    expect(() => validateMediaUpload('chat', 'image/jpeg', 0)).toThrow(
      InvalidMediaError
    );
    expect(() =>
      validateMediaUpload('chat', 'image/jpeg', 5 * 1024 * 1024 + 1)
    ).toThrow(/Image files cannot exceed/);
  });

  it('sanitizes filenames without allowing directory components', () => {
    expect(safeOriginalName('../../invoice?.pdf')).toBe('invoice_.pdf');
  });
});

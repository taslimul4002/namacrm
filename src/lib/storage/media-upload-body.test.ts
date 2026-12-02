import { describe, expect, it } from 'vitest';

import {
  BodyTooLargeError,
  readCappedBody,
} from './media-upload-body';

describe('readCappedBody', () => {
  it('reads a request body up to the exact limit', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.enqueue(new Uint8Array([3]));
        controller.close();
      },
    });

    await expect(readCappedBody(body, 3)).resolves.toEqual(
      new Uint8Array([1, 2, 3])
    );
  });

  it('cancels a request body that exceeds the limit', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
      },
      cancel() {
        cancelled = true;
      },
    });

    await expect(readCappedBody(body, 1)).rejects.toBeInstanceOf(
      BodyTooLargeError
    );
    expect(cancelled).toBe(true);
  });
});

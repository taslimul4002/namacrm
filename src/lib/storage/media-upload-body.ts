export class BodyTooLargeError extends Error {
  constructor() {
    super('Request body exceeds the allowed size');
  }
}

export async function readCappedBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Uint8Array> {
  if (!body) return new Uint8Array();

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
      throw new BodyTooLargeError();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (!(error instanceof BodyTooLargeError)) {
      await reader.cancel(error).catch(() => undefined);
    }
    throw error;
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

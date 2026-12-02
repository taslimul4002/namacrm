import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadMedia, sendMediaMessage } from "./meta-api";
import { BodyTooLargeError } from "@/lib/storage/media-upload-body";

// Capture the JSON body each helper POSTs to Meta so we can assert the
// exact payload shape per media kind without hitting the network.
interface CapturedBody {
  type?: string;
  image?: Record<string, unknown>;
  video?: Record<string, unknown>;
  document?: Record<string, unknown>;
  audio?: Record<string, unknown>;
}
let captured: CapturedBody | null = null;

function okFetch() {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    captured = init?.body ? (JSON.parse(init.body as string) as CapturedBody) : null;
    return {
      ok: true,
      json: async () => ({ messages: [{ id: "wamid.TEST" }] }),
    } as Response;
  });
}

const BASE = {
  phoneNumberId: "test-phone",
  accessToken: "test-token",
  to: "1234567890",
  link: "https://cdn.example.com/file",
} as const;

describe("sendMediaMessage — payload shape", () => {
  beforeEach(() => {
    captured = null;
    vi.stubGlobal("fetch", okFetch());
  });

  describe("downloadMedia size limits", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("rejects oversized streamed media even without a content-length header", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]))),
      );

      await expect(
        downloadMedia({
          downloadUrl: "https://cdn.example.com/file",
          accessToken: "test-token",
          maxBytes: 3,
        }),
      ).rejects.toBeInstanceOf(BodyTooLargeError);
    });

    it("returns media at the configured size limit", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "image/png" },
          }),
        ),
      );

      await expect(
        downloadMedia({
          downloadUrl: "https://cdn.example.com/file",
          accessToken: "test-token",
          maxBytes: 3,
        }),
      ).resolves.toMatchObject({
        buffer: Buffer.from([1, 2, 3]),
        contentType: "image/png",
      });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends image with a caption and no filename", async () => {
    await sendMediaMessage({ ...BASE, kind: "image", caption: "hello", filename: "x.png" });
    expect(captured?.type).toBe("image");
    expect(captured?.image).toEqual({ link: BASE.link, caption: "hello" });
    expect(captured?.image?.filename).toBeUndefined();
  });

  it("sends document with both caption and filename", async () => {
    await sendMediaMessage({
      ...BASE,
      kind: "document",
      caption: "invoice",
      filename: "invoice.pdf",
    });
    expect(captured?.type).toBe("document");
    expect(captured?.document).toEqual({
      link: BASE.link,
      caption: "invoice",
      filename: "invoice.pdf",
    });
  });

  it("sends audio with NO caption and NO filename (Meta rejects both)", async () => {
    await sendMediaMessage({
      ...BASE,
      kind: "audio",
      caption: "should be dropped",
      filename: "voice.ogg",
    });
    expect(captured?.type).toBe("audio");
    expect(captured?.audio).toEqual({ link: BASE.link });
  });

  it("throws when no link is provided", async () => {
    await expect(
      sendMediaMessage({ ...BASE, link: "", kind: "image" }),
    ).rejects.toThrow(/requires a link/);
  });
});

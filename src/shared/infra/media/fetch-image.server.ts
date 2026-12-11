import { MAX_MEDIA_BYTES, type MediaFetchError } from "@/entities/media/types";
import { BlockedFetchError, currentHostCheck, guardedFetch } from "../sources/safe-fetch.server";

/** No project, user or deployment name reaches an image host (the same string safe-fetch sends to pages). */
const USER_AGENT = "Mozilla/5.0 (compatible; research-bot)";
const TIMEOUT_MS = 15_000;

export type ImageFetch = { ok: true; bytes: Uint8Array } | { ok: false; error: MediaFetchError };

/** Reads the body with a hard cap; null when it is larger. */
async function readBytesCapped(res: Response): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_MEDIA_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

// Duck-typed: a DOMException is not always an Error instance across runtimes.
const isTimeout = (e: unknown) => {
  const name = (e as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
};

/**
 * An image link someone else wrote: https only, every hop checked, size capped while streaming.
 * The Content-Type is not consulted: the caller decides what the file is from its bytes.
 */
export async function fetchImage(url: string): Promise<ImageFetch> {
  try {
    const hostCheck = currentHostCheck();
    const { res } = await guardedFetch(
      url,
      {
        headers: { "User-Agent": USER_AGENT, Accept: "image/jpeg,image/png,image/webp,image/gif" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      { httpsOnly: true, ...(hostCheck ? { isPublic: hostCheck } : {}) },
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, error: res.status === 404 || res.status === 410 ? "gone" : "failed" };
    }
    if (Number(res.headers.get("content-length") ?? 0) > MAX_MEDIA_BYTES) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, error: "too_large" };
    }
    const bytes = await readBytesCapped(res);
    return bytes ? { ok: true, bytes } : { ok: false, error: "too_large" };
  } catch (e) {
    if (e instanceof BlockedFetchError) return { ok: false, error: "blocked" };
    return { ok: false, error: isTimeout(e) ? "timeout" : "failed" };
  }
}

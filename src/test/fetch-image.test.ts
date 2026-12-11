import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_MEDIA_BYTES } from "@/entities/media/types";
import { fetchImage } from "@/shared/infra/media/fetch-image.server";
import { setHostCheck } from "@/shared/infra/sources/safe-fetch.server";

afterEach(() => {
  vi.unstubAllGlobals();
  setHostCheck(null);
});

const PUBLIC = new Set(["img.example.org"]);
function stub(route: (url: string) => Response | Promise<Response>) {
  setHostCheck(async (h) => PUBLIC.has(h));
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      calls.push(String(input));
      return route(String(input));
    }),
  );
  return calls;
}

const streamOf = (bytes: number, headers: Record<string, string> = {}) => {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent >= bytes) return c.close();
      const n = Math.min(100_000, bytes - sent);
      sent += n;
      c.enqueue(new Uint8Array(n));
    },
  });
  return new Response(body, { status: 200, headers });
};

describe("fetchImage", () => {
  it("returns the bytes of a good image, whatever the content type says", async () => {
    stub(
      () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "text/html" } }),
    );
    expect(await fetchImage("https://img.example.org/a.jpg")).toEqual({
      ok: true,
      bytes: new Uint8Array([1, 2, 3]),
    });
  });

  it("asks for images and sends no project name", async () => {
    const seen: RequestInit[] = [];
    setHostCheck(async () => true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: unknown, init: RequestInit) => {
        seen.push(init);
        return new Response(new Uint8Array([1]));
      }),
    );
    await fetchImage("https://img.example.org/a.jpg");
    const h = seen[0]!.headers as Record<string, string>;
    expect(h["Accept"]).toBe("image/jpeg,image/png,image/webp,image/gif");
    expect(h["User-Agent"]).toBe("Mozilla/5.0 (compatible; research-bot)");
  });

  it("refuses http without a request", async () => {
    const calls = stub(() => new Response("x"));
    expect(await fetchImage("http://img.example.org/a.jpg")).toEqual({
      ok: false,
      error: "blocked",
    });
    expect(calls).toEqual([]);
  });

  it("refuses a redirect to a private address and never requests it", async () => {
    const calls = stub(
      () =>
        new Response(null, { status: 302, headers: { location: "https://internal.example/x" } }),
    );
    expect(await fetchImage("https://img.example.org/a.jpg")).toEqual({
      ok: false,
      error: "blocked",
    });
    expect(calls).toEqual(["https://img.example.org/a.jpg"]);
  });

  it("answers gone for 404 and 410, failed for other errors", async () => {
    for (const [status, error] of [
      [404, "gone"],
      [410, "gone"],
      [500, "failed"],
      [403, "failed"],
    ] as const) {
      stub(() => new Response("no", { status }));
      expect(await fetchImage("https://img.example.org/a.jpg")).toEqual({ ok: false, error });
    }
  });

  it("answers too_large for a declared size without reading the body", async () => {
    let read = false;
    stub(() => {
      const r = new Response(
        new ReadableStream(
          {
            pull() {
              read = true;
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { "content-length": String(MAX_MEDIA_BYTES + 1) } },
      );
      return r;
    });
    expect(await fetchImage("https://img.example.org/a.jpg")).toEqual({
      ok: false,
      error: "too_large",
    });
    expect(read).toBe(false);
  });

  it("answers too_large for an undeclared body that grows past the cap", async () => {
    stub(() => streamOf(MAX_MEDIA_BYTES + 500_000));
    expect(await fetchImage("https://img.example.org/a.jpg")).toEqual({
      ok: false,
      error: "too_large",
    });
  });

  it("answers timeout when the request times out", async () => {
    stub(() => {
      throw new DOMException("timed out", "TimeoutError");
    });
    expect(await fetchImage("https://img.example.org/a.jpg")).toEqual({
      ok: false,
      error: "timeout",
    });
  });

  it("answers failed for a transport error", async () => {
    stub(() => {
      throw new TypeError("fetch failed");
    });
    expect(await fetchImage("https://img.example.org/a.jpg")).toEqual({
      ok: false,
      error: "failed",
    });
  });
});

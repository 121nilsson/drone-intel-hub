import { afterEach, describe, expect, it, vi } from "vitest";
import { publicHost } from "@/entities/source/discovery";
import { healthAfterRun } from "@/entities/source/health";
import { fetchOne } from "@/shared/infra/sources/fetch-posts";
import { fetchIntakeText } from "@/shared/infra/sources/intake-fetch.server";
import {
  fetchSourceHandle,
  fetchThirdParty,
  setHostCheck,
} from "@/shared/infra/sources/safe-fetch.server";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup, default: { lookup } }));

afterEach(() => {
  lookup.mockReset();
  vi.unstubAllGlobals();
  setHostCheck(null);
});

/** Hosts the test treats as public; everything else (and any private name) resolves privately. */
const PUBLIC = new Set(["news.example.org", "feed.example.org", "evil.example.org"]);
const resolvesPublic = async (host: string) => PUBLIC.has(host);

function stubFetch(route: (url: string) => Response | undefined) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const url = String(input);
      calls.push(url);
      return route(url) ?? new Response("nope", { status: 404 });
    }),
  );
  return calls;
}

const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });
const html = (body: string) =>
  new Response(body, { status: 200, headers: { "content-type": "text/html" } });

const PARAS = Array.from(
  { length: 6 },
  (_, i) =>
    `<p>Paragraph ${i}: the interceptor drone programme was described at length by the ministry, with figures for range, speed and the number of airframes delivered this quarter.</p>`,
).join("");
const ARTICLE = `<html><head><title>Story</title></head><body><article><h1>Story</h1>${PARAS}</article></body></html>`;

describe("intake fetch of a pasted link", () => {
  const intake = (url: string) => fetchIntakeText({ url });

  it("fetches a normal article", async () => {
    setHostCheck(resolvesPublic);
    const calls = stubFetch(() => html(ARTICLE));
    const r = await intake("https://news.example.org/story");
    expect(r.ok).toBe(true);
    expect(calls).toEqual(["https://news.example.org/story"]);
  });

  it.each([
    "http://127.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://localhost:5432",
    "http://10.0.0.7/admin",
    "http://[::1]/",
  ])("refuses %s without a request", async (url) => {
    setHostCheck(resolvesPublic);
    const calls = stubFetch(() => html(ARTICLE));
    const r = await intake(url);
    expect(r).toEqual({ ok: false, error: "The link leads to a private or unsupported address" });
    expect(calls).toEqual([]);
  });

  it("refuses a public host that redirects to a private one, without requesting the target", async () => {
    setHostCheck(resolvesPublic);
    const calls = stubFetch((url) =>
      url.startsWith("https://evil.example.org")
        ? redirect("http://169.254.169.254/latest/")
        : undefined,
    );
    const r = await intake("https://evil.example.org/go");
    expect(r.ok).toBe(false);
    expect(calls).toEqual(["https://evil.example.org/go"]);
  });

  it("refuses a name that resolves to a private address", async () => {
    setHostCheck(async () => false);
    const calls = stubFetch(() => html(ARTICLE));
    const r = await intake("https://rebinding.example.org/x");
    expect(r.ok).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("links found inside feeds", () => {
  const FEED = (link: string) =>
    `<rss><channel><item><title>Teaser headline</title><description>Short teaser text about a drone.</description><link>${link}</link><guid>g1</guid></item></channel></rss>`;
  const opts = {
    articleText: async (h: string) => (h.length > 200 ? "FULL BODY ".repeat(60) : null),
  };

  it("does not fetch an item link that points at a private address; the post keeps its teaser", async () => {
    setHostCheck(resolvesPublic);
    const calls = stubFetch((url) =>
      url === "https://feed.example.org/rss"
        ? html(FEED("http://169.254.169.254/latest/meta-data/"))
        : undefined,
    );
    const r = await fetchOne(
      { platform: "RSS", handle: "https://feed.example.org/rss" },
      { ...opts, fetchLink: fetchThirdParty, fetchHandle: fetchSourceHandle },
    );
    expect(calls).toEqual(["https://feed.example.org/rss"]);
    expect(r.ok && r.posts[0]!.text).toContain("Short teaser text");
    expect(r.ok && r.posts[0]!.text).not.toContain("FULL BODY");
  });

  it("still follows a public item link to the full body", async () => {
    setHostCheck(resolvesPublic);
    stubFetch((url) =>
      url === "https://feed.example.org/rss"
        ? html(FEED("https://news.example.org/full"))
        : url === "https://news.example.org/full"
          ? html(`<html>${"x".repeat(400)}</html>`)
          : undefined,
    );
    const r = await fetchOne(
      { platform: "RSS", handle: "https://feed.example.org/rss" },
      { ...opts, fetchLink: fetchThirdParty, fetchHandle: fetchSourceHandle },
    );
    expect(r.ok && r.posts[0]!.text).toContain("FULL BODY");
  });

  it("checks where a public source handle redirects to", async () => {
    setHostCheck(resolvesPublic);
    const calls = stubFetch((url) =>
      url === "https://feed.example.org/rss" ? redirect("http://10.0.0.5/feed") : undefined,
    );
    const r = await fetchOne(
      { platform: "RSS", handle: "https://feed.example.org/rss" },
      { fetchHandle: fetchSourceHandle },
    );
    expect(r.ok).toBe(false);
    expect(calls).toEqual(["https://feed.example.org/rss"]);
  });

  it("still fetches an operator-configured internal handle, as before", async () => {
    setHostCheck(resolvesPublic);
    const calls = stubFetch(() => html(FEED("https://news.example.org/full")));
    const r = await fetchOne(
      { platform: "RSS", handle: "https://rsshub:1200/twitter/user/x" },
      { fetchHandle: fetchSourceHandle },
    );
    expect(r.ok).toBe(true);
    expect(calls[0]).toBe("https://rsshub:1200/twitter/user/x");
  });

  it("still fetches an internal X bridge (operator configuration, not guarded)", async () => {
    const calls = stubFetch(() => html(FEED("https://news.example.org/a")));
    const r = await fetchOne(
      { platform: "X", handle: "someone" },
      {
        xBridgeBase: "https://bridge.internal:8080/rss",
        fetchHandle: fetchSourceHandle,
        fetchLink: fetchThirdParty,
      },
    );
    expect(r.ok).toBe(true);
    expect(calls[0]).toBe("https://bridge.internal:8080/rss/someone");
  });
});

/** The real address check, with only the name server's answer made up. */
describe("a source with a public host name", () => {
  const FEED = "<rss><channel><item><title>T</title><guid>g</guid></item></channel></rss>";
  const collect = (url: string) =>
    fetchOne({ platform: "RSS", handle: url }, { fetchHandle: fetchSourceHandle });
  const answers = (...ips: string[]) =>
    lookup.mockResolvedValue(ips.map((address) => ({ address, family: 4 })));
  const lookupFails = (code: string) =>
    lookup.mockImplementation(async (host: string) => {
      throw Object.assign(new Error(`getaddrinfo ${code} ${host}`), { code });
    });

  it("is fetched when all its addresses are public", async () => {
    answers("93.184.215.14");
    const calls = stubFetch(() => html(FEED));
    expect((await collect("https://maker.example.org/rss")).ok).toBe(true);
    expect(calls).toEqual(["https://maker.example.org/rss"]);
  });

  it.each([[["10.0.0.5"]], [["93.184.215.14", "172.18.0.3"]]])(
    "is not requested when it publishes %j",
    async (ips) => {
      answers(...ips);
      const calls = stubFetch(() => html(FEED));
      const r = await collect("https://maker.example.org/rss");
      expect(r).toEqual({ ok: false, error: "blocked: private_host" });
      expect(calls).toEqual([]);
    },
  );

  it("is not requested when its name cannot be looked up", async () => {
    lookupFails("ENOTFOUND");
    const calls = stubFetch(() => html(FEED));
    const r = await collect("https://maker.example.org/rss");
    expect(r.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  // EAI_FAIL and ESERVFAIL are in none of the health rule's words: the message must not rest on them.
  it.each(["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL", "ESERVFAIL"])(
    "is not blamed when this server's name lookups fail (%s), and is when its address is private",
    async (code) => {
      const run = async () =>
        healthAfterRun(
          await Promise.all(
            ["a", "b", "c"].map(async (id) => {
              const r = await collect(`https://${id}.example.org/rss`);
              return {
                s: {
                  id,
                  name: id,
                  platform: "RSS" as const,
                  handle: `https://${id}.example.org/rss`,
                  domain: "Air" as const,
                  notes: "",
                  failStreak: 2,
                },
                host: `${id}.example.org`,
                error: r.ok ? undefined : r.error,
                fetched: 0,
              };
            }),
          ),
        );
      stubFetch(() => html(FEED));
      lookupFails(code);
      expect(await run()).toEqual({ offline: true, spared: 3, patches: [] });
      answers("10.0.0.5");
      const refused = await run();
      expect(refused).toMatchObject({ offline: false, spared: 0 });
      expect(refused.patches.every((p) => p.patch.pausedUntil)).toBe(true);
    },
  );

  it("goes through the guard with an underscore in its name, and is fetched when it is public", async () => {
    const calls = stubFetch((url) =>
      url.endsWith("/moved") ? redirect("http://127.0.0.1/admin") : html(FEED),
    );
    answers("93.184.215.14");
    expect((await collect("https://my_site.example.org/rss")).ok).toBe(true);
    expect(await collect("https://my_site.example.org/moved")).toEqual({
      ok: false,
      error: "blocked: private_host",
    });
    answers("10.0.0.5");
    expect((await collect("https://my_site.example.org/rss")).ok).toBe(false);
    expect(calls).toEqual(["https://my_site.example.org/rss", "https://my_site.example.org/moved"]);
    // The stubbed fetch follows nothing itself: that the guard asked is what this shows.
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true);
  });

  it("is still not a source to discover with such a name", () => {
    expect(publicHost("my_site.example.org")).toBe(false);
    expect(publicHost("site.example.org")).toBe(true);
  });

  it("still reaches a container on the compose network without a lookup", async () => {
    const calls = stubFetch(() => html(FEED));
    expect((await collect("https://rsshub:1200/twitter/user/x")).ok).toBe(true);
    expect(calls).toEqual(["https://rsshub:1200/twitter/user/x"]);
    expect(lookup).not.toHaveBeenCalled();
  });
});

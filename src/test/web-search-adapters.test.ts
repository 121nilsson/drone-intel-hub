import { afterEach, describe, expect, it, vi } from "vitest";
import { createBraveSearch, parseBrave } from "@/shared/infra/search/brave";
import { createWebSearch } from "@/shared/infra/search/select.server";
import { createSearxngSearch, parseSearxng } from "@/shared/infra/search/searxng";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const BRAVE_BODY = {
  type: "search",
  query: { original: "Geran-3 range km" },
  web: {
    type: "search",
    results: [
      {
        title: "Geran-3 jet drone",
        url: "https://example.org/a",
        description: "Range 1000 km",
        age: "2 days ago",
      },
      { title: "No description", url: "https://example.net/b" },
      { title: "No url" },
      "garbage",
    ],
  },
};

const SEARX_BODY = {
  query: "Geran-3 range km",
  results: [
    {
      url: "https://example.org/a",
      title: "Geran-3",
      content: "Range 1000 km",
      engine: "duckduckgo",
    },
    { url: "https://example.net/b" },
    { title: "No url" },
  ],
};

function stubFetch(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const text = typeof body === "string" ? body : JSON.stringify(body);
      return new Response(text, { status });
    }),
  );
  return calls;
}

describe("Brave adapter", () => {
  it("parses a real-shaped response and keeps only rows with a url", () => {
    expect(parseBrave(BRAVE_BODY, 10)).toEqual([
      { url: "https://example.org/a", title: "Geran-3 jet drone", snippet: "Range 1000 km" },
      { url: "https://example.net/b", title: "No description", snippet: "" },
    ]);
    expect(parseBrave(BRAVE_BODY, 1)).toHaveLength(1);
  });

  it("survives a malformed response", () => {
    for (const bad of [null, "x", 3, {}, { web: null }, { web: { results: "no" } }])
      expect(parseBrave(bad, 5)).toEqual([]);
  });

  it("sends only the query, the key and a generic user agent", async () => {
    const calls = stubFetch(BRAVE_BODY);
    const out = await createBraveSearch("KEY").search("Geran-3 range km", { limit: 3 });
    expect(out).toHaveLength(2);
    const { url, init } = calls[0]!;
    expect(url).toBe("https://api.search.brave.com/res/v1/web/search?q=Geran-3+range+km&count=3");
    const headers = init!.headers as Record<string, string>;
    expect(headers["X-Subscription-Token"]).toBe("KEY");
    expect(headers["User-Agent"]).toBe("Mozilla/5.0 (compatible; research-bot)");
    expect(Object.keys(headers).sort()).toEqual(["Accept", "User-Agent", "X-Subscription-Token"]);
  });

  it("treats a body that is not JSON as no results and an HTTP error as a failure", async () => {
    stubFetch("<html>oops</html>");
    expect(await createBraveSearch("K").search("q", { limit: 3 })).toEqual([]);
    stubFetch({ error: "rate" }, 429);
    await expect(createBraveSearch("K").search("q", { limit: 3 })).rejects.toThrow("HTTP 429");
  });
});

describe("SearXNG adapter", () => {
  it("parses a real-shaped response and keeps only rows with a url", () => {
    expect(parseSearxng(SEARX_BODY, 10)).toEqual([
      { url: "https://example.org/a", title: "Geran-3", snippet: "Range 1000 km" },
      { url: "https://example.net/b", title: "", snippet: "" },
    ]);
  });

  it("survives a malformed response", () => {
    for (const bad of [null, "x", [], {}, { results: {} }])
      expect(parseSearxng(bad, 5)).toEqual([]);
  });

  it("asks for the json format on the configured instance, with the query and nothing else", async () => {
    const calls = stubFetch(SEARX_BODY);
    await createSearxngSearch("http://searx.internal:8080/").search("Geran-3 range km", {
      limit: 5,
    });
    expect(calls[0]!.url).toBe("http://searx.internal:8080/search?q=Geran-3+range+km&format=json");
    expect(Object.keys(calls[0]!.init!.headers as object).sort()).toEqual(["Accept", "User-Agent"]);
  });

  const searx = () => createSearxngSearch("https://s.example");

  it("fails on an answer that is not a search answer, so no target is rested for it", async () => {
    for (const body of ["<html>Making sure you're not a bot!</html>", { error: "x" }, null]) {
      stubFetch(body);
      await expect(searx().search("q", { limit: 2 })).rejects.toThrow("not return a search answer");
    }
    stubFetch("forbidden", 403);
    await expect(searx().search("q", { limit: 2 })).rejects.toThrow("HTTP 403");
  });

  /** An instance that answers the control query with `control` and any other with no results. */
  function stubEmpty(control: unknown[], unresponsive: unknown[] = []) {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const q = new URL(String(url)).searchParams.get("q")!;
        asked.push(q);
        const results = q === "wikipedia" ? control : [];
        return new Response(JSON.stringify({ results, unresponsive_engines: unresponsive }));
      }),
    );
    return asked;
  }

  it("returns no results when the instance works, also with one engine blocked", async () => {
    const asked = stubEmpty(
      [{ url: "https://a.example", engine: "yahoo" }],
      [["duckduckgo", "CAPTCHA"]],
    );
    expect(await searx().search("Qzx-9", { limit: 2 })).toEqual([]);
    expect(asked).toEqual(["Qzx-9", "wikipedia"]);
  });

  it("fails when every engine that works now had failed on the query itself", async () => {
    const control = [
      { url: "https://a.example", engine: "yahoo" },
      { url: "https://b.example", engine: "keenable" },
    ];
    const timedOut = ["yahoo", "keenable"].map((e) => [e, "timeout"]);
    stubEmpty(control, timedOut);
    await expect(searx().search("Qzx-9", { limit: 2 })).rejects.toThrow("yahoo: timeout");
    stubEmpty(control, timedOut.slice(0, 1));
    expect(await searx().search("Qzx-9", { limit: 2 })).toEqual([]);
    const shared = { url: "https://a.example", engine: "yahoo", engines: ["yahoo", "keenable"] };
    stubEmpty([shared], timedOut.slice(0, 1));
    expect(await searx().search("Qzx-9", { limit: 2 })).toEqual([]);
  });

  it("fails when the instance finds nothing for the control either, and names who refused", async () => {
    stubEmpty(
      [],
      [
        ["duckduckgo", "CAPTCHA"],
        ["bing", "access denied"],
      ],
    );
    await expect(searx().search("Qzx-9", { limit: 2 })).rejects.toThrow(
      "duckduckgo: CAPTCHA, bing: access denied",
    );
    stubEmpty([]);
    await expect(searx().search("Qzx-9", { limit: 2 })).rejects.toThrow("no engine that answered");
  });

  it("asks no control question when there are results", async () => {
    const calls = stubFetch(SEARX_BODY);
    await searx().search("q", { limit: 2 });
    expect(calls).toHaveLength(1);
  });
});

describe("provider selection", () => {
  it("is the null adapter without a key or an instance", () => {
    vi.stubEnv("BRAVE_SEARCH_API_KEY", "");
    vi.stubEnv("SEARXNG_URL", "");
    expect(createWebSearch().provider).toBe("none");
  });

  it("prefers Brave, then SearXNG", () => {
    vi.stubEnv("SEARXNG_URL", "https://s.example");
    expect(createWebSearch().provider).toBe("searxng");
    vi.stubEnv("BRAVE_SEARCH_API_KEY", "k");
    expect(createWebSearch().provider).toBe("brave");
  });
});

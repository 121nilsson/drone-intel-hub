import type { WebSearch, WebSearchResult } from "@/shared/contracts/web-search";
import { GENERIC_USER_AGENT, SEARCH_TIMEOUT_MS, readJson } from "./common";

/**
 * SearXNG, `GET <base>/search?q=&format=json` (the instance must have the json format enabled);
 * results are in `results[]` as `{ url, title, content }`. Written from the public API
 * description, not run against an instance. The base URL is the operator's own setting.
 */
export function createSearxngSearch(baseUrl: string): WebSearch {
  const base = baseUrl.replace(/\/+$/, "").replace(/\/search$/, "");
  return {
    provider: "searxng",
    async search(query, { limit }) {
      const url = `${base}/search?${new URLSearchParams({ q: query, format: "json" })}`;
      const r = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": GENERIC_USER_AGENT },
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });
      if (!r.ok) throw new Error(`SearXNG returned HTTP ${r.status}`);
      return parseSearxng(await readJson(r), limit);
    },
  };
}

export function parseSearxng(body: unknown, limit: number): WebSearchResult[] {
  const rows = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(rows)) return [];
  const out: WebSearchResult[] = [];
  for (const row of rows) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (typeof r["url"] !== "string" || !r["url"]) continue;
    out.push({
      url: r["url"],
      title: typeof r["title"] === "string" ? r["title"] : "",
      snippet: typeof r["content"] === "string" ? r["content"] : "",
    });
    if (out.length >= limit) break;
  }
  return out;
}

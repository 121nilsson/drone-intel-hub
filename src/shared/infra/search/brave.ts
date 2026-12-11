import type { WebSearch, WebSearchResult } from "@/shared/contracts/web-search";
import { GENERIC_USER_AGENT, SEARCH_TIMEOUT_MS, readJson } from "./common";

const ENDPOINT = "https://api.search.brave.com/res/v1/web/search";

/** Brave's web search returns at most 20 results a call. */
const MAX_COUNT = 20;

/**
 * Brave Search API, `GET /res/v1/web/search?q=&count=` with the key in `X-Subscription-Token`;
 * results are in `web.results[]` as `{ url, title, description }`. Written from the public API
 * description, not run against the service.
 */
export function createBraveSearch(apiKey: string): WebSearch {
  return {
    provider: "brave",
    async search(query, { limit }) {
      const url = `${ENDPOINT}?${new URLSearchParams({
        q: query,
        count: String(Math.max(1, Math.min(limit, MAX_COUNT))),
      })}`;
      const r = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": GENERIC_USER_AGENT,
          "X-Subscription-Token": apiKey,
        },
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });
      if (!r.ok) throw new Error(`Brave Search returned HTTP ${r.status}`);
      return parseBrave(await readJson(r), limit);
    },
  };
}

export function parseBrave(body: unknown, limit: number): WebSearchResult[] {
  const rows = (body as { web?: { results?: unknown } } | null)?.web?.results;
  if (!Array.isArray(rows)) return [];
  const out: WebSearchResult[] = [];
  for (const row of rows) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (typeof r["url"] !== "string" || !r["url"]) continue;
    out.push({
      url: r["url"],
      title: typeof r["title"] === "string" ? r["title"] : "",
      snippet: typeof r["description"] === "string" ? r["description"] : "",
    });
    if (out.length >= limit) break;
  }
  return out;
}

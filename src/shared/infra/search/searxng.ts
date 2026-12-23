import type { WebSearch, WebSearchResult } from "@/shared/contracts/web-search";
import { GENERIC_USER_AGENT, SEARCH_TIMEOUT_MS, readJson } from "./common";

/** Any working web search has results for this. It is all that a control sends. */
const CONTROL_QUERY = "wikipedia";

/**
 * SearXNG, `GET <base>/search?q=&format=json` (the instance must have the json format enabled);
 * results are in `results[]` as `{ url, title, content }`. The base URL is the operator's own
 * setting; docker-compose.yml has an instance.
 *
 * SearXNG answers 200 with no results when the engines behind it refuse it, and not every engine
 * says that it did (`unresponsive_engines`). The caller remembers an empty search as "the web has
 * nothing" and rests the target for weeks, so an empty answer is returned only when the same
 * instance finds something for a control query. Otherwise it is a failure, like a body that is not
 * a search answer (a public instance's bot check).
 */
export function createSearxngSearch(baseUrl: string): WebSearch {
  const base = baseUrl.replace(/\/+$/, "").replace(/\/search$/, "");
  const ask = async (query: string): Promise<unknown> => {
    const url = `${base}/search?${new URLSearchParams({ q: query, format: "json" })}`;
    const r = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": GENERIC_USER_AGENT },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!r.ok) throw new Error(`SearXNG returned HTTP ${r.status}`);
    const body = await readJson(r);
    if (!Array.isArray((body as { results?: unknown } | null)?.results))
      throw new Error("SearXNG did not return a search answer (bot check, or not SearXNG)");
    return body;
  };
  return {
    provider: "searxng",
    async search(query, { limit }) {
      const body = await ask(query);
      const results = parseSearxng(body, limit);
      if (results.length === 0 && parseSearxng(await ask(CONTROL_QUERY), 1).length === 0)
        throw new Error(`SearXNG finds nothing at all${refusals(body)}`);
      return results;
    },
  };
}

/** The engines that failed, as SearXNG lists them: `[["duckduckgo", "CAPTCHA"]]`. */
function refusals(body: unknown): string {
  const rows = (body as { unresponsive_engines?: unknown }).unresponsive_engines;
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const named = rows.map((row) => (Array.isArray(row) ? row.join(": ") : String(row)));
  return ` (${named.join(", ").slice(0, 200)})`;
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

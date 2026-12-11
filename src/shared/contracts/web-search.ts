export interface WebSearchResult {
  url: string;
  title: string;
  snippet: string;
}

/**
 * Port for a web search provider. A query is a catalogue name and attribute words and nothing
 * else: no user, project or deployment detail is ever passed in. `search` throws when the
 * provider fails (so a loop can stop), and returns an empty list for an answer it cannot read.
 */
export interface WebSearch {
  /** `none` is the null adapter: nothing is configured and `search` always returns nothing. */
  readonly provider: "brave" | "searxng" | "none";
  search(query: string, opts: { limit: number }): Promise<WebSearchResult[]>;
}

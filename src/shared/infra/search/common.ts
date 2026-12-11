/** No project, user or deployment name: a search provider learns only the query. */
export const GENERIC_USER_AGENT = "Mozilla/5.0 (compatible; research-bot)";

export const SEARCH_TIMEOUT_MS = 10_000;

/** The JSON body, or null when it is not JSON: an unreadable answer is "no results", not a crash. */
export async function readJson(r: Response): Promise<unknown> {
  try {
    return await r.json();
  } catch {
    return null;
  }
}

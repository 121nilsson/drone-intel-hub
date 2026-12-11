import type { IntakeFetchResult } from "./intake-fetch.functions";
import { fetchThirdParty } from "./safe-fetch.server";

const FETCH_TIMEOUT_MS = Number(process.env["FETCH_TIMEOUT_MS"] ?? 15_000);
/** Guard against reading a huge page into memory; article extraction caps its own output. */
const MAX_BYTES = Number(process.env["FETCH_MAX_BYTES"] ?? 2_000_000);
/**
 * How much of the article is returned to the analyst. This only fetches and extracts; the
 * extraction call happens later in the normal intake flow, which has its own prompt budget
 * (`EXTRACT_PROMPT_CHARS`). Capping here as well cut what was stored on the candidate at the
 * opening of the article, so a link fetched by hand lost facts the same way a feed did.
 */
const MAX_ARTICLE_CHARS = Number(process.env["FETCH_ARTICLE_MAX_CHARS"] ?? 50_000);

/** Fetch the article behind a pasted link and return its text; never throws. */
export async function fetchIntakeText(data: { url: string }): Promise<IntakeFetchResult> {
  try {
    // The link is the analyst's paste, but where it leads (and where it redirects) is a third
    // party's choice: every hop must be a public host, so it cannot read the server's network.
    const res = await fetchThirdParty(data.url, {
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; DroneIntelHub/1.0)",
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9,text/*;q=0.8",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} (${new URL(data.url).host})` };
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!type.includes("html") && !type.startsWith("text/"))
      return { ok: false, error: `Unsupported content type${type ? `: "${type}"` : ""}` };
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return { ok: false, error: "The page is too large to read" };
    let html = await res.text();
    if (html.length > MAX_BYTES) html = html.slice(0, MAX_BYTES);
    const { extractArticleText } = await import("../article.server");
    const text = await extractArticleText(html, data.url);
    if (!text)
      return {
        ok: false,
        error: `No readable article found at the link (${new URL(data.url).host})`,
      };
    return { ok: true, text: text.slice(0, MAX_ARTICLE_CHARS) };
  } catch (e) {
    if ((e as Error).name === "BlockedFetchError")
      return { ok: false, error: "The link leads to a private or unsupported address" };
    return {
      ok: false,
      error: `Could not fetch the link${(e as Error).message ? `: ${(e as Error).message}` : ""}`,
    };
  }
}

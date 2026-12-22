import {
  BlockedFetchError,
  currentHostCheck,
  guardedFetch,
  readCapped,
} from "@/shared/infra/sources/safe-fetch.server";
import { FETCH_TIMEOUT_MS } from "@/shared/infra/sources/fetch-posts";

/**
 * Wikidata's public API, as the external-answers loop reads it. Every request goes through the
 * same guard as a URL someone else wrote (safe-fetch.server.ts): https, public host, every redirect
 * checked, the body capped. Wikidata's answers are third-party data like any post: they are parsed
 * as JSON into a closed shape (external-answers.ts) and never reach a prompt.
 *
 * No project, user or deployment name is sent: the User-Agent is generic unless the owner sets one.
 */

const API = "https://www.wikidata.org/w/api.php";
const USER_AGENT = "research-bot/1.0 (catalogue cross-check; read-only)";
/**
 * Wikimedia asks automated clients for a User-Agent with contact details and throttles generic
 * ones. The owner may set one (WIKIDATA_USER_AGENT, read at call time); nothing is sent otherwise.
 */
const userAgent = () => process.env["WIKIDATA_USER_AGENT"]?.trim() || USER_AGENT;
/** wbgetentities takes at most 50 ids; fewer keep an answer under the body cap. */
export const ENTITY_BATCH = 20;
export const CLASS_BATCH = 10;
/** Pause between calls, so a night's run is a trickle and never a burst (about 5 minutes). */
const PAUSE_MS = 1000;
/** A 429 or 503 is retried once, after Retry-After (at most this long). */
const MAX_RETRY_WAIT_MS = 20_000;
const RETRIES = 1;

/** One search hit: the item and the texts it was found by (its label and the matched text). */
export interface SearchHit {
  id: string;
  texts: string[];
}

/** Wikidata still refused after the retry: the run stops searching. */
export class WikidataRateLimitedError extends Error {
  override readonly name = "WikidataRateLimitedError";
}

/** An answer over the body cap: a batch is split, and an item too large alone is left unread. */
export class WikidataTooLargeError extends Error {
  override readonly name = "WikidataTooLargeError";
}

export interface WikidataClient {
  /** Items whose label or alias matches `name`, best first. */
  search(name: string, language: "en" | "ru" | "uk"): Promise<SearchHit[]>;
  /**
   * The entities, keyed by id as Wikidata returns them (a missing one carries `missing`). Throws
   * when the call fails, so a failure is never read as "Wikidata no longer says so".
   */
  entities(
    ids: readonly string[],
    props: "labels|aliases|claims" | "claims" | "labels",
  ): Promise<Record<string, unknown>>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(params: Record<string, string>, attempt = 0): Promise<unknown> {
  const url = `${API}?${new URLSearchParams({ ...params, format: "json", maxlag: "5" })}`;
  const check = currentHostCheck();
  let res: Response;
  await sleep(PAUSE_MS);
  try {
    ({ res } = await guardedFetch(
      url,
      {
        headers: { "User-Agent": userAgent(), Accept: "application/json" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
      { httpsOnly: true, ...(check ? { isPublic: check } : {}) },
    ));
  } catch (e) {
    throw new Error(
      `Wikidata request failed: ${e instanceof BlockedFetchError ? e.reason : String(e)}`,
      { cause: e },
    );
  }
  if ((res.status === 429 || res.status === 503) && attempt < RETRIES) {
    const after = Number(res.headers.get("retry-after"));
    await sleep(
      Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 5000, MAX_RETRY_WAIT_MS),
    );
    return getJson(params, attempt + 1);
  }
  if (res.status === 429) throw new WikidataRateLimitedError("Wikidata answered 429");
  if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
  const body = await readCapped(res);
  if (body === null) throw new WikidataTooLargeError("Wikidata answer too large");
  const json = JSON.parse(body) as Record<string, unknown>;
  if (json["error"])
    throw new Error(`Wikidata error: ${JSON.stringify(json["error"]).slice(0, 200)}`);
  return json;
}

export const wikidataClient: WikidataClient = {
  async search(name, language) {
    const json = (await getJson({
      action: "wbsearchentities",
      search: name.slice(0, 120),
      language,
      uselang: language,
      type: "item",
      limit: "7",
    })) as { search?: { id?: unknown; label?: unknown; match?: { text?: unknown } }[] };
    return (json.search ?? []).flatMap((r) =>
      typeof r.id === "string" && /^Q\d+$/.test(r.id)
        ? [
            {
              id: r.id,
              texts: [r.label, r.match?.text].filter((t): t is string => typeof t === "string"),
            },
          ]
        : [],
    );
  },

  async entities(ids, props) {
    if (!ids.length) return {};
    const json = (await getJson({
      action: "wbgetentities",
      ids: ids.join("|"),
      props,
      languages: "en|ru|uk",
    })) as { entities?: Record<string, unknown> };
    return json.entities ?? {};
  },
};

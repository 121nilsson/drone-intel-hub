import {
  BlockedFetchError,
  currentHostCheck,
  guardedFetch,
  readCapped,
} from "@/shared/infra/sources/safe-fetch.server";
import { FETCH_TIMEOUT_MS } from "@/shared/infra/sources/fetch-posts";
import type { MakerItem } from "@/entities/drone/maker-site";
import { DRONE_CLASSES } from "./external-answers";

/**
 * Wikidata's public API, as the external-answers loop reads it. Every request goes through the
 * same guard as a URL someone else wrote (safe-fetch.server.ts): https, public host, every redirect
 * checked, the body capped. Wikidata's answers are third-party data like any post: they are parsed
 * as JSON into a closed shape (external-answers.ts) and never reach a prompt.
 *
 * No project, user or deployment name is sent: the User-Agent is generic unless the owner sets one.
 */

const API = "https://www.wikidata.org/w/api.php";
const SPARQL = "https://query.wikidata.org/sparql";
const USER_AGENT = "research-bot/1.0 (catalogue cross-check; read-only)";
/**
 * Wikimedia asks automated clients for a User-Agent with contact details and throttles generic
 * ones. The owner may set one (WIKIDATA_USER_AGENT, read at call time); nothing is sent otherwise.
 */
const userAgent = () => process.env["WIKIDATA_USER_AGENT"]?.trim() || USER_AGENT;
/** wbgetentities takes at most 50 ids; fewer keep an answer under the body cap. */
export const ENTITY_BATCH = 20;
export const CLASS_BATCH = 10;
/** Names asked for in one search query: about 3 to 8 seconds of the query service's time. */
export const SEARCH_BATCH = 200;
/** The query service gives an answer or gives up within a minute. */
const SPARQL_TIMEOUT_MS = 65_000;
/**
 * Pause between calls, so a night's run is a trickle and never a burst. A client without contact
 * details may make about ten calls a minute (measured 2026-12-23: limited after some nine).
 */
const pauseMs = () => (process.env["WIKIDATA_USER_AGENT"]?.trim() ? 1000 : 6500);
/** A 429 or 503 is retried once, after Retry-After (at most this long). */
const MAX_RETRY_WAIT_MS = 20_000;
const RETRIES = 1;

/** One search hit: the item and the name asked for that is its label or alias. */
export interface SearchHit {
  id: string;
  name: string;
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
  /**
   * The items of a drone or counter-drone class (DRONE_CLASSES, at any depth) whose label or alias
   * is one of `names`, at most SEARCH_BATCH of them. Asked in one query: one call a name was
   * limited after about nine of a night's 250.
   */
  search(names: readonly string[]): Promise<SearchHit[]>;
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

const getJson = (params: Record<string, string>) =>
  request(`${API}?${new URLSearchParams({ ...params, format: "json", maxlag: "5" })}`);

async function request(url: string, init: RequestInit = {}, attempt = 0): Promise<unknown> {
  const check = currentHostCheck();
  let res: Response;
  await sleep(pauseMs());
  try {
    ({ res } = await guardedFetch(
      url,
      {
        ...init,
        headers: { Accept: "application/json", ...init.headers, "User-Agent": userAgent() },
        signal: AbortSignal.timeout(init.method ? SPARQL_TIMEOUT_MS : FETCH_TIMEOUT_MS),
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
    return request(url, init, attempt + 1);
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

/** A name as a SPARQL string: a catalogue name can come from a post, so nothing in it may end it. */
const literal = (s: string) =>
  `"${s
    .slice(0, 120)
    .replace(/\p{Cc}/gu, " ")
    .replace(/[\\"]/g, "\\$&")}"`;

/** Each name as the label it may be, in the languages of its script. */
const labels = (names: readonly string[]) =>
  names.flatMap((n) =>
    (/\p{Script=Cyrillic}/u.test(n) ? ["ru", "uk"] : ["en", "mul"]).map(
      (language) => `${literal(n)}@${language}`,
    ),
  );

/** One fact a row, so an item with two sites and three types is five rows and not a product. */
export function makersQuery(names: readonly string[]): string {
  const fact = (kind: string, pattern: string) => `{ ${pattern} BIND("${kind}" AS ?kind) }`;
  return (
    `SELECT DISTINCT ?item ?name ?kind ?value WHERE { hint:Query hint:optimizer "None" . ` +
    `VALUES ?name { ${labels(names).join(" ")} } ?item rdfs:label|skos:altLabel ?name . ` +
    `?item wdt:P856 ?anySite . ` +
    [
      fact("site", "?item wdt:P856 ?value ."),
      fact("country", "?item wdt:P17/wdt:P297 ?value ."),
      fact("about", '?item wdt:P31/rdfs:label ?value . FILTER(LANG(?value) = "en")'),
      fact("about", '?item schema:description ?value . FILTER(LANG(?value) = "en")'),
    ].join(" UNION ") +
    " }"
  );
}

type Binding = Record<string, { value?: unknown } | undefined>;

async function sparql(query: string): Promise<Binding[]> {
  const json = (await request(SPARQL, {
    method: "POST",
    headers: {
      Accept: "application/sparql-results+json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ query }).toString(),
  })) as { results?: { bindings?: Binding[] } };
  return json.results?.bindings ?? [];
}

const itemId = (b: Binding) => /\/(Q\d+)$/.exec(String(b["item"]?.value ?? ""))?.[1];

/** The items with a website that carry one of these names (a run's makers, some twenty names). */
export async function findMakers(names: readonly string[]): Promise<MakerItem[]> {
  if (!names.length) return [];
  const out = new Map<string, MakerItem>();
  for (const b of await sparql(makersQuery(names.slice(0, SEARCH_BATCH)))) {
    const id = itemId(b);
    const [name, kind, value] = [b["name"]?.value, b["kind"]?.value, b["value"]?.value];
    if (!id || typeof name !== "string" || typeof value !== "string") continue;
    const key = `${id} ${name}`;
    const item = out.get(key) ?? { id, name, sites: [], countries: [], about: [] };
    out.set(key, item);
    if (kind === "site") item.sites.push(value);
    else if (kind === "country") item.countries.push(value);
    else if (kind === "about") item.about.push(value);
  }
  return [...out.values()];
}

/**
 * The joins run in the order written: the names first, then each item's classes. Left to itself the
 * service walks the class tree first and takes 8 to 25 seconds a batch instead of 2 to 8.
 */
export function searchQuery(names: readonly string[]): string {
  const values = labels(names);
  const classes = [...DRONE_CLASSES].map((c) => `wd:${c}`).join(", ");
  return (
    `SELECT DISTINCT ?item ?name WHERE { hint:Query hint:optimizer "None" . ` +
    `VALUES ?name { ${values.join(" ")} } ?item rdfs:label|skos:altLabel ?name . ` +
    `?item (wdt:P31|wdt:P279)/wdt:P279* ?class . FILTER(?class IN (${classes})) }`
  );
}

export const wikidataClient: WikidataClient = {
  async search(names) {
    if (!names.length) return [];
    return (await sparql(searchQuery(names))).flatMap((b) => {
      const id = itemId(b);
      const name = b["name"]?.value;
      return id && typeof name === "string" ? [{ id, name }] : [];
    });
  },

  async entities(ids, props) {
    if (!ids.length) return {};
    const json = (await getJson({
      action: "wbgetentities",
      ids: ids.join("|"),
      props,
      languages: "en|mul|ru|uk",
    })) as { entities?: Record<string, unknown> };
    return json.entities ?? {};
  },
};

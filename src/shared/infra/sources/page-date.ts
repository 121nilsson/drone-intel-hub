import { readTime } from "@/entities/dispatch/post-time";
import type { FetchedProvenance } from "@/entities/dispatch/types";
import { normalizeDate } from "@/entities/normalization/dates";

/**
 * The day a web page says it was published, read by rule from its markup. The page's own word, used
 * as a feed's date is: it decides which of an outlet's reports is the latest, it places in time the
 * events a report tells of, and two reports with one photograph count as one witness only when they
 * are close in time.
 *
 * Read in this order, and the first place that states anything decides:
 *  1. `article:published_time` in a meta element, and `datePublished` of an article in JSON-LD;
 *  2. a `time` element marked as the publication (`itemprop="datePublished"`, `pubdate`, or the class
 *     `published`) under the heading of a page that calls itself an article, and the element of the class `article-date`
 *     (Defense Express marks its date no other way, and it is most of what we have without one).
 *
 * A place that states two different days states none: a list of other articles carries their dates in
 * the same markup. One teaser or comment alone cannot be told that way, so neither a `time` beside the
 * article nor a JSON-LD article with another address counts. So does a page dated only as a `WebPage`: that is when a CMS made the page, and a
 * maker's product page made in 2020 says today what it says today.
 */
export interface PageDate {
  /** A day ("2026-11-03") or a moment (ISO, UTC), whichever the page states. */
  value: string;
  /** Where it stood, for the post's provenance. */
  field: string;
  /** As the page wrote it. */
  original: string;
}

const DAY_MS = 86_400_000;
/** The web's first news sites. An earlier year is a CMS's empty date. */
const FIRST_YEAR = 1995;
/** Longer than any date, shorter than what the archive stores as one. */
const MAX_CHARS = 64;

const ISO = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?: ?(?:Z|[+-]\d\d:?\d\d))?)?$/;
/** The clock after a written-out day: "11 листопада 2024, 10:27". */
const CLOCK = /[,\s]+\d{1,2}:\d\d(?::\d\d)?$/;

/** A whole date, or undefined: "2026-11", "3 hours ago" and "03 / 11 / 2026" are none. */
function wholeDate(raw: string): string | undefined {
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s || s.length > MAX_CHARS) return undefined;
  let value: string | undefined;
  if (ISO.test(s)) {
    // A day the month does not have ("2026-02-31") rolls over to the next one when it is parsed.
    if (!normalizeDate(s.slice(0, 10))) return undefined;
    const at = readTime(s.length > 10 ? s.replace(" ", "T").replace(/ (?=[Z+-])/, "") : s);
    value = at === undefined ? undefined : s.length > 10 ? new Date(at).toISOString() : s;
    // "03.11.2026" may put the month first.
  } else if (/\p{L}/u.test(s)) value = normalizeDate(s.replace(CLOCK, ""));
  return value && Number(value.slice(0, 4)) >= FIRST_YEAR ? value : undefined;
}

const ARTICLE = /(?:Article|BlogPosting|Report|PressRelease)$/;

/** An address with its path read alike however it is escaped; undefined when it names no page. */
function pageAt(
  address: unknown,
  base: string,
): { path: string; query: URLSearchParams } | undefined {
  if (typeof address !== "string" || !URL.canParse(address, base)) return undefined;
  const { pathname, searchParams: query } = new URL(address, base);
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // Compared as written.
  }
  path = path.replace(/\/+$/, "").toLowerCase();
  return path ? { path, query } : undefined;
}

/**
 * Whether a JSON-LD article gives another page's address. Many give none, or the site's own. A
 * parameter only one address has is a tracker's; one they give differently is another page.
 */
function isAnother(article: Record<string, unknown>, url: string): boolean {
  const page = article["mainEntityOfPage"];
  const own = pageAt(url, url);
  const named = [
    article["url"],
    page && typeof page === "object" ? (page as Record<string, unknown>)["@id"] : page,
  ].flatMap((a) => pageAt(a, url) ?? []);
  return (
    named.length > 0 &&
    !named.some(
      (n) =>
        n.path === own?.path &&
        [...n.query].every(([k, v]) => !own.query.has(k) || own.query.get(k) === v),
    )
  );
}

/** The page's own articles in JSON-LD: top level or in `@graph`, not one nested in another. */
function jsonLdArticles(document: Document, url: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const read = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(read);
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    if (o["@graph"]) read(o["@graph"]);
    if ([o["@type"]].flat().some((t) => typeof t === "string" && ARTICLE.test(t)))
      if (!isAnother(o, url)) out.push(o);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      read(JSON.parse(s.textContent ?? ""));
    } catch {
      // Another block, or the meta element, may still state it.
    }
  }
  return out;
}

const contents = (document: Document, property: string): string[] =>
  [...document.querySelectorAll(`meta[property="${property}"], meta[name="${property}"]`)].flatMap(
    (e) => e.getAttribute("content") ?? [],
  );

/** More of one mark than this is a list. Not read at all: nested ones would cost their square. */
const MANY = 20;
/** What stands beside the article: teasers, comments, menus. */
const BESIDE =
  'aside, nav, footer, article article, [class*="comment" i], [id*="comment" i], [class*="related" i], [class*="latest" i], [class*="recent" i]';
/** In the same article, or main part, as the page's heading. */
const underHeading = (e: Element): boolean =>
  !!(e.closest("article") ?? e.closest("main"))?.querySelector("h1");

function written(document: Document, selector: string): string[] {
  const found = [...document.querySelectorAll(selector)];
  if (found.length > MANY) return [];
  return found
    .filter((e) => !e.closest(BESIDE) && (e.localName !== "time" || underHeading(e)))
    .map((e) => e.getAttribute("datetime") || (e.textContent ?? ""));
}

/** One statement: the same moment in two zones, or a day and a moment on it. */
function agree(read: readonly PageDate[]): boolean {
  let [first, last] = [Infinity, -Infinity];
  for (const r of read) {
    const at = readTime(r.value)!;
    first = Math.min(first, at);
    last = Math.max(last, at);
  }
  // The day as each wrote it, before the zone moved it.
  const day = (r: PageDate) =>
    ISO.test(r.original) ? r.original.slice(0, 10) : r.value.slice(0, 10);
  return last - first < DAY_MS || read.every((r) => day(r) === day(read[0]!));
}

/**
 * Reads the page before anything rewrites it (Readability does). Never throws: a page whose date
 * cannot be read still has its text.
 */
export function statedDate(document: Document, url: string): PageDate | undefined {
  try {
    const articles = jsonLdArticles(document, url);
    const isArticle =
      articles.length > 0 || contents(document, "og:type").some((t) => /^article$/i.test(t.trim()));
    const places: (() => [field: string, found: string[]][])[] = [
      () => [
        ["article:published_time", contents(document, "article:published_time")],
        [
          "datePublished",
          articles.flatMap((a) =>
            typeof a["datePublished"] === "string" ? a["datePublished"] : [],
          ),
        ],
      ],
      () => [
        [
          "time",
          isArticle
            ? written(
                document,
                'time[itemprop="datePublished"], time[pubdate], time[class~="published"]',
              )
            : [],
        ],
        ["article-date", written(document, '[class~="article-date"]')],
      ],
    ];
    for (const place of places) {
      const read = place().flatMap(([field, found]) =>
        found.flatMap((original): PageDate[] => {
          const value = wholeDate(original);
          return value ? [{ value, field, original: original.trim() }] : [];
        }),
      );
      if (read.length) return agree(read) ? read[0] : undefined;
    }
  } catch (e) {
    console.error("[page-date] could not read a page's date", e);
  }
  return undefined;
}

/** The farthest a page's own clock can be ahead of UTC. */
const AHEAD_MS = 14 * 3_600_000;

/**
 * Whether a page first stored at `storedAt` can have been published on this day: not on a later one.
 * The page's day is its own zone's: Defense Express prints tomorrow's from 22:00 UTC on.
 */
export function dateHolds(date: PageDate, storedAt: string): boolean {
  const stored = readTime(storedAt);
  if (stored === undefined) return false;
  return date.value.slice(0, 10) <= new Date(stored + AHEAD_MS).toISOString().slice(0, 10);
}

/** What a page fetched now gives its post: the date and where it stood, or nothing. */
export function datedBy(
  date: PageDate | undefined,
  adapterId: string,
): { date: string; provenance: FetchedProvenance } | Record<string, never> {
  if (!date || !dateHolds(date, new Date().toISOString())) return {};
  return {
    date: date.value,
    provenance: {
      adapterId,
      sourceTimestamp: {
        field: date.field,
        semantics: "source_published",
        originalValue: date.original,
        evidence: "declared",
      },
    },
  };
}

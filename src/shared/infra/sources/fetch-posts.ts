import { mapWithConcurrency } from "./pool";
import type { MonitoredSource, SourcePlatform } from "@/entities/source/types";
import type { ExecutionProvenance, FetchedProvenance } from "@/entities/dispatch/types";
import type { FetchedMedia, MediaKind } from "@/entities/media/types";
import { MAX_LINK_KEYS, linkKeys } from "@/entities/source/discovery";
import {
  cleanMediaUrl,
  dedupeMedia,
  looksDecorative,
  tagAttr,
} from "@/entities/media/collect-media";

type SourcePick = { platform: SourcePlatform; handle: string };
import { getFilterForPlatform } from "./content-filters";
import { datedBy, type PageDate } from "./page-date";

export interface FetchedPost {
  id: string;
  text: string;
  url: string;
  date?: string | undefined;
  /** Image links the post carried, in document order. Links only: no bytes are fetched here. */
  media?: FetchedMedia[];
  /** Where its links point (`linkKeys`). `text` has lost them with the markup. */
  linksTo?: string[];
  /** Adapter-declared provenance. Never asserts independent verification. */
  provenance?: FetchedProvenance;
}
export type FetchResult = { ok: true; posts: FetchedPost[] } | { ok: false; error: string };

// CDATA must be unwrapped BEFORE tag stripping: `<![CDATA[text]]>` otherwise matches the
// tag regex as one giant "tag" and the entire value is discarded. Nearly every RSS <title>
// and <description> is CDATA-wrapped, so this ordering silently yields zero posts per feed.
const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();

const UA = { "User-Agent": "Mozilla/5.0 (compatible; DroneINT/1.0)" };

/**
 * Deadline for every request one source costs. Exists to bound a hang, not to police latency - a
 * slow RSS host is legitimate, a dead one must not hold a whole sync pass open. Server callers can
 * override it (or pass 0 to disable) through FetchOptions; see FETCH_TIMEOUT_MS in
 * fetch-posts.server.ts, which mirrors the PROVIDER_TIMEOUT_MS convention in the README.
 */
export const FETCH_TIMEOUT_MS = 15_000;

/** Lanes the collection pool runs in. ~79 sources at 6 is ~13 rounds of the slowest host. */
export const FETCH_CONCURRENCY = 6;

/**
 * Host a source's requests actually hit, so the collection pool can serialise sources that share
 * one (five GitHub release atoms, for instance) without throttling the rest.
 */
export function sourceHost(s: SourcePick): string {
  if (s.platform === "Telegram") return "t.me";
  if (s.platform === "Bluesky") return "public.api.bsky.app";
  try {
    return new URL(s.handle).hostname;
  } catch {
    return "unknown";
  }
}

const TG_MEDIA_KIND: Record<string, MediaKind> = {
  tgme_widget_message_photo_wrap: "photo",
  tgme_widget_message_video_thumb: "video_thumb",
  link_preview_image: "link_preview",
};

/** Pictures a Telegram message carries, in document order. The channel's avatar is an <img>, never read. */
function telegramMedia(block: string): FetchedMedia[] {
  const found: FetchedMedia[] = [];
  for (const tag of block.match(/<(?:a|i)\b[^>]*>/g) ?? []) {
    const cls = tag.match(/class="([^"]*)"/)?.[1]?.split(/\s+/) ?? [];
    const token = cls.find((c) => c in TG_MEDIA_KIND);
    if (!token) continue;
    const raw = tag.match(/background-image:\s*url\(\s*(['"]?)([^'")]+)\1\s*\)/)?.[2];
    const url = raw ? cleanMediaUrl(raw) : undefined;
    if (url) found.push({ url, kind: TG_MEDIA_KIND[token]! });
  }
  return dedupeMedia(found);
}

/** The addresses a piece of markup links to. One pass, so its time grows with the length. */
function hrefsIn(markup: string): string[] {
  const out: string[] = [];
  for (const m of markup.matchAll(/<a\s([^<>]*)>/gi)) {
    const href = tagAttr(m[0], "href");
    if (href) out.push(href.replace(/&amp;/g, "&"));
  }
  return out;
}

const withLinks = (hrefs: string[], url: string): Pick<FetchedPost, "linksTo"> => {
  const linksTo = linkKeys(hrefs, url);
  return linksTo.length ? { linksTo } : {};
};

function parseTelegram(html: string, chan: string): FetchedPost[] {
  const out: FetchedPost[] = [];
  const blocks = html.split('class="tgme_widget_message_wrap').slice(1);
  const filter = getFilterForPlatform("Telegram");
  for (const b of blocks) {
    const post = b.match(/data-post="([^"]+)"/)?.[1];
    const txt = b.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1];
    const date = b.match(/datetime="([^"]+)"/)?.[1];
    const media = telegramMedia(b);
    // A picture alone makes a post (a link preview does not: it is the linked page's picture).
    const pictured = media.some((m) => m.kind === "photo" || m.kind === "video_thumb");
    if (!post || (!txt && !pictured)) continue;
    const text = txt ? filter(decode(txt)) : "";
    if (text.length < 20 && !pictured) continue;
    // Language bias removed: the stage-2 DRONE_HINT gate (Cyrillic-aware) decides relevance;
    // this fetch-time English-only filter silently discarded Ukrainian-language posts. See prior
    // measurement: @DeepStateUA and @ssternenko collected zero due to this gate. The downstream
    // relevance gate remains the single source of truth, so Telegram posts stay language-fair.
    // A forward names the channel it came from in a link above the text.
    const from = b.match(/<a\s[^<>]*tgme_widget_message_forwarded_from_name[^<>]*>/)?.[0] ?? "";
    out.push({
      id: `tg:${post}`,
      text,
      url: `https://t.me/${post}`,
      date,
      ...(media.length ? { media } : {}),
      ...withLinks(hrefsIn(from + (txt ?? "")), `https://t.me/${post}`),
      provenance: {
        adapterId: "telegram",
        ...(date !== undefined
          ? {
              sourceTimestamp: {
                field: "datetime",
                semantics: "source_published" as const,
                originalValue: date,
                evidence: "declared" as const,
              },
            }
          : {}),
      },
    });
  }
  return out.reverse().slice(0, 20);
}

/**
 * Ceiling on one RSS item's stored text. Feeds that publish full articles (the WordPress common
 * case) used to be cut at 3000 characters mid-sentence, so the pipeline only ever saw the
 * opening of a story. Aligned with the Readability bodies' own ceiling: a dispatch is one
 * document either way, and the store's document cap is an order of magnitude above both. The
 * extractor's context budget is applied on the prompt side, not here.
 */
const RSS_ITEM_CHARS = 50_000;

const IMAGE_PATH = /\.(?:jpe?g|png|webp)$/i;

/** An item's own markup, before `decode` strips its tags. Escaped markup (&lt;img ...&gt;) is common. */
function itemMarkup(descRaw: string, tag: "img" | "a"): string {
  const markup = descRaw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  // Asked per tag: unescaping an item for its links could break an image it carries unescaped.
  return new RegExp(`&lt;\\s*${tag}\\b`, "i").test(markup)
    ? markup
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, "&")
    : markup;
}

/** Pictures an RSS or Atom item points at: its attachments first, then images inside its markup. */
function rssMedia(it: string, markup: string, link: string): FetchedMedia[] {
  const found: FetchedMedia[] = [];
  const base = /^https:/i.test(link) ? link : undefined;
  const add = (
    raw: string | undefined,
    kind: MediaKind,
    attrs?: Parameters<typeof looksDecorative>[1],
  ) => {
    const url = raw ? cleanMediaUrl(raw, base) : undefined;
    if (url && !looksDecorative(url, attrs)) found.push({ url, kind });
  };
  for (const tag of it.match(/<enclosure\b[^>]*>/gi) ?? []) {
    const type = tagAttr(tag, "type");
    const url = tagAttr(tag, "url");
    const isImage = type
      ? /^image\//i.test(type)
      : url !== undefined && IMAGE_PATH.test(url.split(/[?#]/)[0] ?? "");
    if (isImage) add(url, "enclosure");
  }
  for (const tag of it.match(/<media:content\b[^>]*>/gi) ?? []) {
    if (tagAttr(tag, "medium") === "image" || /^image\//i.test(tagAttr(tag, "type") ?? ""))
      add(tagAttr(tag, "url"), "enclosure");
  }
  for (const tag of it.match(/<media:thumbnail\b[^>]*>/gi) ?? [])
    add(tagAttr(tag, "url"), "enclosure");
  for (const tag of markup.match(/<img\b[^>]*>/gi) ?? []) {
    const w = Number(tagAttr(tag, "width"));
    const h = Number(tagAttr(tag, "height"));
    add(tagAttr(tag, "src"), "inline", {
      ...(Number.isFinite(w) && w > 0 ? { width: w } : {}),
      ...(Number.isFinite(h) && h > 0 ? { height: h } : {}),
      ...(tagAttr(tag, "class") !== undefined ? { cls: tagAttr(tag, "class")! } : {}),
    });
  }
  return dedupeMedia(found);
}

function parseRss(xml: string, adapterId = "rss"): FetchedPost[] {
  const items = xml.split(/<item[\s>]|<entry[\s>]/).slice(1);
  return (
    items
      .slice(0, 20)
      .map((it) => {
        const title = decode(it.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? "");
        const descRaw =
          it.match(
            /<(?:description|summary|content:encoded|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content:encoded|content)>/,
          )?.[1] ?? "";
        const desc = decode(descRaw);
        const link =
          it.match(/<link[^>]*>([^<]+)<\/link>/)?.[1] ??
          it.match(/<link[^>]*href="([^"]+)"/)?.[1] ??
          "";
        const guid = it.match(/<(?:guid|id)[^>]+>([^<]+)</)?.[1] ?? link ?? title;
        // One regex over three element names, first match in document order. Capture WHICH element
        // was selected: `updated` is not publication time, and A must not have to guess later.
        const dateMatch = it.match(/<(pubDate|published|updated)>([^<]+)</);
        const dateField = dateMatch?.[1];
        const date = dateMatch?.[2];
        const filter = getFilterForPlatform("RSS");
        const filteredText = filter(`${title}. ${desc}`);
        const media = rssMedia(it, itemMarkup(descRaw, "img"), link.trim());
        return {
          id: `rss:${guid.trim()}`,
          text: filteredText.slice(0, RSS_ITEM_CHARS),
          url: link.trim(),
          date,
          ...(media.length ? { media } : {}),
          ...withLinks(hrefsIn(itemMarkup(descRaw, "a")), link.trim()),
          provenance: {
            adapterId,
            ...(dateField !== undefined && date !== undefined
              ? {
                  sourceTimestamp: {
                    field: dateField,
                    semantics:
                      dateField === "updated"
                        ? ("unknown" as const)
                        : ("source_published" as const),
                    originalValue: date,
                    evidence: "declared" as const,
                  },
                }
              : {}),
          },
        };
      })
      // An attached picture keeps a short item (a caption-only post); inline images do not.
      .filter((p) => p.text.length > 40 || (p.media ?? []).some((m) => m.kind === "enclosure"))
  );
}

/**
 * The address behind an index link. HubSpot writes the visit into every link it renders
 * (`?__hstc=…&__hssc=…`), and the address is the post's id: kept, one page would be a new post each
 * time the site renders it again. Null for what is not a page: `mailto:`, `javascript:`, a broken one.
 */
function linkUrl(href: string, pageUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(href.replace(/&amp;/g, "&"), pageUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const visit = [...u.searchParams.keys()].filter((k) => k.startsWith("__hs"));
  for (const k of visit) u.searchParams.delete(k);
  return u.toString();
}

/** A link's label, markup included: shorter is a button, longer is a block and not a headline. */
const MIN_LABEL_CHARS = 25;
const MAX_LABEL_CHARS = 300;

/**
 * The page is third-party text, so it is read in time that grows with its length: one pattern for tag,
 * address and label together took a second on 8 kB of unclosed links, and nothing can interrupt it.
 */
function parseWeb(html: string, url: string): FetchedPost[] {
  const out: FetchedPost[] = [];
  const re = /<a\s([^<>]*)>/g;
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 25) {
    const target = /(?:^|\s)href="([^"#]+)"/.exec(m[1] ?? "")?.[1];
    if (!target) continue;
    const label = html.slice(re.lastIndex, re.lastIndex + MAX_LABEL_CHARS + "</a>".length);
    const end = label.indexOf("</a>", MIN_LABEL_CHARS);
    if (end < 0) continue;
    re.lastIndex += end;
    const text = decode(label.slice(0, end));
    if (text.split(" ").length < 5 || seen.has(text)) continue;
    const href = linkUrl(target, url);
    if (!href) continue;
    seen.add(text);
    out.push({ id: `web:${href}`, text, url: href });
  }
  return out;
}

/** Ceiling on follow-up requests per source, so one source cannot cost a dozen fetches. */
const MAX_FOLLOWS = 3;
/**
 * RSS goes deeper than a web index. A teaser item holds a headline and a hook; the story is
 * behind the link, so following eight of a feed's twenty items buys the bodies the extractor
 * works from, while a full-text feed needs no follow-up at all.
 */
const MAX_RSS_FOLLOWS = 8;
const FOLLOW_CONCURRENCY = 3;
/** Below this, Readability has found chrome rather than an article, so the anchor text stays. */
const MIN_ARTICLE_CHARS = 400;
/** Above this a body is truncated: dispatches are stored, and the store caps a document. */
const MAX_ARTICLE_CHARS = 50_000;
/** RSS items shorter than this are usually a teaser, and are worth following to the article. */
const RSS_TEASER_CHARS = 500;

type TextResult =
  { ok: true; body: string; status: number } | { ok: false; error: string; status: number };

/** One short pause before the single retry: long enough for a blip or a 503 to clear, not a stall. */
const RETRY_DELAY_MS = 500;

/**
 * Retry once on what a second try can fix: a timeout or network error (status 0), a 5xx, or a 429.
 * A 4xx is the source's answer (gone, forbidden, wrong URL) and repeating it only costs a request.
 */
const retryable = (r: TextResult) =>
  !r.ok && (r.status === 0 || r.status === 429 || r.status >= 500);

/** A request function; the server injects a guarded one for URLs it did not choose. */
export type HttpFetch = (url: string, init: RequestInit) => Promise<Response>;

async function getText(
  url: string,
  timeoutMs: number,
  http: HttpFetch = fetch,
): Promise<TextResult> {
  const first = await getTextOnce(url, timeoutMs, http);
  if (!retryable(first)) return first;
  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  return getTextOnce(url, timeoutMs, http);
}

async function getTextOnce(
  url: string,
  timeoutMs: number,
  http: HttpFetch = fetch,
): Promise<TextResult> {
  const signal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
  try {
    const r = await http(url, { headers: UA, ...(signal ? { signal } : {}) });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}`, status: r.status };
    return { ok: true, body: await r.text(), status: r.status };
  } catch (e) {
    // AbortSignal.timeout rejects with a TimeoutError whose message is platform-specific, so it is
    // classified here (the same way transportError() does for provider calls).
    const name = e instanceof Error ? e.name : "";
    // A refused hop (private address, bad redirect) is an answer, not a blip: no retry.
    if (name === "BlockedFetchError")
      return { ok: false, error: (e as Error).message, status: 400 };
    if (name === "TimeoutError" || name === "AbortError")
      return { ok: false, error: "Fetch timeout", status: 0 };
    return { ok: false, error: e instanceof Error ? e.message : "Fetch failed", status: 0 };
  }
}

const capped = (text: string) =>
  text.length > MAX_ARTICLE_CHARS ? text.slice(0, MAX_ARTICLE_CHARS) : text;

type ArticleBody = {
  text: string;
  media: FetchedMedia[];
  links?: string[];
  published?: PageDate;
};
type BodyExtractor = (html: string, url: string) => Promise<ArticleBody | null>;

/** `article` (text and pictures) when given, else `articleText` as it always was; none: no extractor. */
function bodyExtractor(opts: FetchOptions): BodyExtractor | undefined {
  if (opts.article) return opts.article;
  const textOnly = opts.articleText;
  if (!textOnly) return undefined;
  return async (html, url) => {
    const text = await textOnly(html, url);
    return text ? { text, media: [] } : null;
  };
}

/** A body that is too short is chrome, and contributes neither text nor pictures. */
const acceptBody = (b: ArticleBody | null): ArticleBody | null =>
  b && b.text.length >= MIN_ARTICLE_CHARS ? { ...b, text: capped(b.text) } : null;

/** The article read behind a post's link: its text, and the post's own pictures and links first. */
function takeBody(post: FetchedPost, body: ArticleBody): void {
  const media = dedupeMedia([...(post.media ?? []), ...body.media]);
  const linksTo = [
    ...new Set([...(post.linksTo ?? []), ...linkKeys(body.links ?? [], post.url)]),
  ].slice(0, MAX_LINK_KEYS);
  Object.assign(post, {
    text: body.text,
    ...(media.length ? { media } : {}),
    ...(linksTo.length ? { linksTo } : {}),
    // A feed's own date for the item stands.
    ...(post.date ? {} : datedBy(body.published, post.provenance?.adapterId ?? "web")),
  });
}

/** Fetch `url` and extract its article body, or null if either step fails. */
async function articleAt(url: string, timeoutMs: number, extract: BodyExtractor, http?: HttpFetch) {
  const r = await getText(url, timeoutMs, http);
  if (!r.ok) return null;
  return acceptBody(await extract(r.body, url));
}

export interface FetchOptions {
  /** Deadline for the source page and any follow-up request. 0 disables. */
  timeoutMs?: number;
  /**
   * Article body extraction, injected by the server (it needs a DOM, so jsdom is imported
   * server-side only). Absent in the browser, where sources are fetched through the server
   * function - which is also why this is a parameter and not an import.
   */
  articleText?: (html: string, url: string) => Promise<string | null>;
  /** Like `articleText`, and also the picture links of the article. Preferred when both are given. */
  article?: (html: string, url: string) => Promise<ArticleBody | null>;
  /**
   * How a URL found inside fetched content (a feed item link, a link on an index page) is
   * requested. Those URLs are written by the feed, not by the operator: the server injects a
   * guarded request that refuses private addresses on every hop. Absent in tests and the browser.
   */
  fetchLink?: HttpFetch;
  /** How the source's own handle URL is requested; guards where it redirects to. */
  fetchHandle?: HttpFetch;
  /** Links whose bodies are fetched, on top of the source page. */
  maxFollows?: number;
  /**
   * Which of these post ids the archive already holds. With it an index page spends its follows on
   * links it has not read before; without it (no database) on the first ones of the page.
   */
  storedIds?: (ids: string[]) => Promise<ReadonlySet<string>>;
  /** Total requests this source may cost, the page itself included. */
  maxRequests?: number;
  /** Operator-supplied RSS bridge base URL for X/Twitter. Env-controlled, never a source field. */
  xBridgeBase?: string;
  /** Fall back to Jina Reader instead of an RSS bridge when no bridge URL is available. */
  xJinaReader?: boolean;
  /** Declared environment/build of the adapter that interprets the source time field. */
  execution?: ExecutionProvenance;
}

/**
 * The page says itself that it is one dated article. Both marks are needed: a front page can call
 * itself an article (Oryx's list of losses does), and a CMS can date an ordinary page.
 */
function declaresArticle(html: string): boolean {
  const metas = html.match(/<meta\s[^<>]*>/gi) ?? [];
  const has = (name: RegExp, content: RegExp) => metas.some((m) => name.test(m) && content.test(m));
  return (
    has(/\b(?:property|name)=["']?og:type\b/i, /\bcontent=["']?article\b/i) &&
    has(/\b(?:property|name)=["']?article:published_time\b/i, /\bcontent=["']?\d{4}-/i)
  );
}

/**
 * A Web source is an article page, an index of links, or both at once: a maker's page has a text of
 * its own and the news under it.
 *
 * Readability finds a "body" on most index pages (the teasers, a cookie notice), so a body does not
 * say that the page is an article. Taking it for one hid the news of 11 sources behind a single post
 * from 2026-10-08 on. So the page's own text is one post and its links are the others, and only a
 * page that declares itself an article is that text alone.
 *
 * A few links per run are replaced with their article bodies. A stored post is never read again, so a
 * link stored as a headline stays one: with `storedIds` the follows go to the links the archive lacks,
 * and those beyond the budget are left out until the next run instead of being stored as headlines.
 * Menu links come first on most pages; this way they cost their follow once and not on every run.
 * Links without a query go first: an address that changes with every rendering has the change there,
 * looks new each time, and would otherwise keep the others waiting for ever.
 *
 * Post ids stay the URL throughout, so re-collecting a source still dedupes on the external id.
 */
async function webPosts(html: string, pageUrl: string, opts: FetchOptions): Promise<FetchedPost[]> {
  const extract = bodyExtractor(opts);
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  // The page is already in hand: extracting here must not fetch it a second time.
  const body = extract ? acceptBody(await extract(html, pageUrl)) : null;
  const page: FetchedPost[] = body
    ? [
        {
          id: `web:${pageUrl}`,
          text: body.text,
          url: pageUrl,
          ...(body.media.length ? { media: dedupeMedia(body.media) } : {}),
          ...withLinks(body.links ?? [], pageUrl),
          ...datedBy(body.published, "web"),
        },
      ]
    : [];
  if (body && declaresArticle(html)) return page;

  const links = parseWeb(html, pageUrl);
  const follow = Math.min(opts.maxFollows ?? MAX_FOLLOWS, MAX_FOLLOWS);
  const budget = Math.max(0, (opts.maxRequests ?? follow + 1) - 1); // the page itself cost one
  if (!extract || budget === 0 || links.length === 0) return [...page, ...links];

  const stored = await opts.storedIds?.(links.map((l) => l.id));
  // One address can stand under several labels, and the page can link to itself.
  const taken = new Set(page.map((p) => p.id));
  const top: FetchedPost[] = [];
  const waiting = new Set<FetchedPost>();
  const inTurn = stored
    ? [...links.filter((l) => !l.url.includes("?")), ...links.filter((l) => l.url.includes("?"))]
    : links;
  for (const link of inTurn) {
    if (stored?.has(link.id) || taken.has(link.id)) continue;
    if (top.length < budget) {
      taken.add(link.id);
      top.push(link);
    } else if (stored) waiting.add(link);
  }

  const bodies = await mapWithConcurrency(top, FOLLOW_CONCURRENCY, (link) =>
    articleAt(link.url, timeoutMs, extract, opts.fetchLink),
  );
  for (let i = 0; i < top.length; i++) {
    const settled = bodies[i];
    const read = settled?.status === "fulfilled" ? settled.value : null;
    // Degradation is per post: a failed or too-short body keeps the anchor text.
    if (read) takeBody(top[i]!, read);
  }
  return [...page, ...links.filter((l) => !waiting.has(l))];
}

/** Follow the items that are only a teaser ("read more") to the article behind them. */
async function rssPosts(xml: string, opts: FetchOptions): Promise<FetchedPost[]> {
  const posts = parseRss(xml);
  const extract = bodyExtractor(opts);
  if (!extract) return posts;
  const follow = Math.min(opts.maxFollows ?? MAX_RSS_FOLLOWS, MAX_RSS_FOLLOWS);
  const teasers = posts.filter((p) => p.url && p.text.length < RSS_TEASER_CHARS).slice(0, follow);
  if (teasers.length === 0) return posts;

  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const bodies = await mapWithConcurrency(teasers, FOLLOW_CONCURRENCY, (p) =>
    articleAt(p.url, timeoutMs, extract, opts.fetchLink),
  );
  for (let i = 0; i < teasers.length; i++) {
    const settled = bodies[i];
    const body = settled?.status === "fulfilled" ? settled.value : null;
    // Only the text is replaced: the `rss:` id and the URL keep dedupe and archive links stable.
    if (body && body.text.length > teasers[i]!.text.length) takeBody(teasers[i]!, body);
  }
  return posts;
}

/**
 * Fetches recent public posts for one monitored source. Pure transport logic with no
 * TanStack or database imports, so the browser button, the scheduled task, and unit tests
 * all share it. X has no first-party path without a paid API; a bridge can be supplied.
 */
function parseJinaTwitter(body: string): FetchedPost[] {
  const out: FetchedPost[] = [];
  const seen = new Set<string>();
  const chunks = body.split(/\n\s*\*\s+/);
  for (const chunk of chunks) {
    const m = chunk.match(/https:\/\/x\.com\/[A-Za-z0-9_]+\/status\/(\d+)/);
    if (!m) continue;
    const url = m[0]!;
    const id = m[1]!;
    if (seen.has(id)) continue;
    seen.add(id);
    const text = chunk
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1 ")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length < 20) continue;
    const collectedAt = new Date().toISOString();
    out.push({
      id,
      text,
      url,
      date: collectedAt,
      provenance: {
        adapterId: "x-jina",
        sourceTimestamp: {
          field: "collection_time",
          semantics: "collection_time",
          originalValue: collectedAt,
          evidence: "declared",
        },
      },
    });
    if (out.length >= 10) break;
  }
  return out;
}

async function fetchOneInner(source: SourcePick, opts: FetchOptions): Promise<FetchResult> {
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  try {
    if (source.platform === "X") {
      const handle = source.handle.replace(/^@/, "").trim();
      if (!/^[A-Za-z0-9_]{1,64}$/.test(handle)) return { ok: false, error: "Invalid X handle" };
      if (opts.xBridgeBase) {
        if (!/^https:\/\//.test(opts.xBridgeBase))
          return { ok: false, error: "X_BRIDGE_BASE must start with https://" };
        const r = await getText(opts.xBridgeBase.replace(/\/$/, "") + "/" + handle, timeoutMs);
        if (!r.ok) return { ok: false, error: r.status ? "X " + r.status : r.error };
        return { ok: true, posts: parseRss(r.body, "x-bridge") };
      }
      if (opts.xJinaReader) {
        const r = await getText("https://r.jina.ai/https://x.com/" + handle, timeoutMs);
        if (!r.ok) return { ok: false, error: r.status ? "X/Jina " + r.status : r.error };
        const posts = parseJinaTwitter(r.body);
        return posts.length
          ? { ok: true, posts }
          : { ok: false, error: "X/Jina returned no posts" };
      }
      return { ok: false, error: "X/Twitter needs X_BRIDGE_BASE or X_JINA_READER=1" };
    }
    if (source.platform === "Telegram") {
      const chan = source.handle.replace(/^@|^https?:\/\/t\.me\/(s\/)?/, "").split("/")[0] ?? "";
      if (!/^[A-Za-z0-9_]{3,64}$/.test(chan))
        return { ok: false, error: "Invalid Telegram handle" };
      const r = await getText(`https://t.me/s/${chan}`, timeoutMs);
      // An HTTP status keeps its wording; a transport failure keeps its own message.
      if (!r.ok) return { ok: false, error: r.status ? `Telegram ${r.status}` : r.error };
      return { ok: true, posts: parseTelegram(r.body, chan) };
    }
    const isBluesky = source.platform === "Bluesky";
    if (isBluesky) {
      return fetchBluesky(source, timeoutMs);
    }
    if (!/^https:\/\//.test(source.handle))
      return { ok: false, error: "URL must start with https://" };
    const r = await getText(source.handle, timeoutMs, opts.fetchHandle);
    if (!r.ok) return { ok: false, error: r.error };
    const isFeed = source.platform === "RSS" || /<rss|<feed/i.test(r.body.slice(0, 500));
    const posts = isFeed
      ? await rssPosts(r.body, opts)
      : await webPosts(r.body, source.handle, opts);
    // A Web index/article may state no date, but the parser that produced it is still known.
    // A Web URL that is actually a feed goes through parseRss and keeps that adapter id instead.
    return {
      ok: true,
      posts: isFeed
        ? posts
        : posts.map((p) =>
            p.provenance === undefined ? { ...p, provenance: { adapterId: "web" } } : p,
          ),
    };
  } catch (e) {
    // parseWeb/parseRss can throw on malformed markup; a parser failure must fail this source only.
    return { ok: false, error: e instanceof Error ? e.message : "Fetch failed" };
  }
}

/** Public entry: attaches the caller-declared adapter execution to every returned post. */
export async function fetchOne(source: SourcePick, opts: FetchOptions = {}): Promise<FetchResult> {
  const result = await fetchOneInner(source, opts);
  if (!result.ok || opts.execution === undefined) return result;
  return {
    ok: true,
    posts: result.posts.map((p) => ({
      ...p,
      provenance: {
        ...(p.provenance ?? { adapterId: "unknown" }),
        adapterExecution: opts.execution!,
      },
    })),
  };
}

async function fetchBluesky(source: SourcePick, timeoutMs: number): Promise<FetchResult> {
  const { handle } = source;
  // @ts-expect-error - noUncheckedIndexedAccess makes destructured handle possibly undefined,
  // but SourcePick.handle is declared as string, so the non-null assertion is safe.
  const cleaned = handle!
    .replace(/^@/, "")
    .replace(/^https?:\/\/bsky\.app\/profile\//, "")
    .split("/")[0]
    .trim();
  if (!/^[A-Za-z0-9._-]{3,253}$/.test(cleaned))
    return { ok: false, error: "Invalid Bluesky handle" };
  const url =
    "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=" +
    encodeURIComponent(cleaned) +
    "&limit=20";
  const r = await getText(url, timeoutMs);
  if (!r.ok) return { ok: false, error: r.status ? `Bluesky ${r.status}` : r.error };
  try {
    const data = JSON.parse(r.body);
    const posts = (data.feed ?? [])
      .map((item: unknown) => {
        const p = (item as { post?: unknown }).post;
        if (!p || typeof p !== "object") return null;
        const uri = (p as { uri?: string }).uri;
        const rkey = typeof uri === "string" ? uri.split("/").pop() : undefined;
        const record = (p as { record?: unknown }).record as
          { text?: string; createdAt?: string } | undefined;
        if (!rkey || !record?.text) return null;
        const createdAt = record.createdAt;
        const hasCreatedAt = typeof createdAt === "string" && createdAt.length > 0;
        return {
          id: `bsky:${rkey}`,
          text: record.text,
          url: `https://bsky.app/profile/${cleaned}/post/${rkey}`,
          ...(hasCreatedAt ? { date: createdAt } : {}),
          provenance: {
            adapterId: "bluesky",
            // A known field name is not a value. Without createdAt there is no source timestamp.
            ...(hasCreatedAt
              ? {
                  sourceTimestamp: {
                    field: "record.createdAt",
                    semantics: "author_declared_created" as const,
                    originalValue: createdAt as string,
                    evidence: "declared" as const,
                  },
                }
              : {}),
          },
        };
      })
      .filter((p: FetchedPost | null): p is FetchedPost => p !== null && p.text.length > 20);
    return posts.length ? { ok: true, posts } : { ok: false, error: "Bluesky returned no posts" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Bluesky parse failed" };
  }
}

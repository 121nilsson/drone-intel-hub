import { postTime } from "@/entities/dispatch/post-time";
import { isNearDuplicate } from "@/entities/dispatch/simhash";
import type { RawDispatch } from "@/entities/dispatch/types";
import { NO_SIGNAL_STORED, type SourceYield } from "@/entities/source/cadence";
import { outletKey } from "@/entities/source/outlet-record";
import type { MonitoredSource } from "@/entities/source/types";

/**
 * Source discovery: the archive points at channels and outlets the system does not follow. A
 * candidate is one that enough independent monitored outlets cite in drone-relevant posts. This
 * file only finds and judges; the fetch test and every write are in
 * shared/infra/sources/source-discovery.server.ts.
 *
 * A hostile channel can try to get itself adopted by being cited, so a citation counts only from
 * a source the system already follows (not one still on probation), two independent outlets are
 * needed, and an adopted source is on probation: `onProbation` is what a gate reads to refuse it
 * as an independent witness.
 */

export const DISCOVERY_WINDOW_MS = 30 * 86_400_000;
export const MIN_CITATIONS = 3;
export const MIN_CITING_OUTLETS = 2;
export const PROBATION_MS = 21 * 86_400_000;
/** A candidate the fetch test turned down is not tried again for this long. */
export const DECLINE_MS = 30 * 86_400_000;
export const MIN_PARSED_POSTS = 5;
/**
 * The share of a candidate's newest posts that must be about drones or a catalogued system. Set on
 * 2026-12-29 from 39 candidates that passed a bar of one post: general news (CBS, NBC, The Hill,
 * Al Jazeera) had 0 to 5 %, trade outlets 20 to 100 %. The eight followed feeds most claims come from
 * have 25 to 70 %, one 10 %, so a good source is sometimes turned down; it is tried again after
 * DECLINE_MS.
 */
export const MIN_ON_TOPIC_SHARE = 0.3;
/** A source of figures names systems. Without this, city and region channels pass on air-raid news. */
export const MIN_NAMING_POSTS = 1;

/** What a candidate's fetch test found in the posts it parsed. */
export interface FetchTestCount {
  parsed: number;
  /** About drones or counter-drone systems, or naming a system in the catalogue. */
  onTopic: number;
  /** Naming a system in the catalogue. */
  naming: number;
}

/** Why the fetch test turns a candidate down; null when it passes. */
export function fetchTestFailure(t: FetchTestCount): string | null {
  if (t.parsed < MIN_PARSED_POSTS)
    return `only ${t.parsed} parsed posts, ${MIN_PARSED_POSTS} needed`;
  if (t.onTopic < t.parsed * MIN_ON_TOPIC_SHARE)
    return `${t.onTopic} of ${t.parsed} parsed posts on topic, ${Math.ceil(t.parsed * MIN_ON_TOPIC_SHARE)} needed`;
  if (t.naming < MIN_NAMING_POSTS)
    return `none of ${t.parsed} parsed posts names a system in the catalogue`;
  return null;
}

/** The order passing candidates are adopted in: most posts naming a system, then the largest share. */
export const byWorth = (a: FetchTestCount, b: FetchTestCount): number =>
  b.naming - a.naming || b.onTopic / b.parsed - a.onTopic / a.parsed;

/**
 * Hosts that are not sources: social platforms (Telegram channels are handled apart), video hosts,
 * link shorteners, CDNs and file hosts, app stores, reference sites, search engines, archivers.
 * A host matches itself and its subdomains.
 */
export const BLOCKED_HOSTS: readonly string[] = [
  // social and messaging
  "facebook.com",
  "fb.com",
  "fb.me",
  "instagram.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "linkedin.com",
  "reddit.com",
  "pinterest.com",
  "threads.net",
  "vk.com",
  "ok.ru",
  "whatsapp.com",
  "wa.me",
  "discord.com",
  "discord.gg",
  "signal.org",
  "bsky.app",
  "bsky.social",
  "mastodon.social",
  "threads.com",
  "truthsocial.com",
  "max.ru",
  "linktr.ee",
  "telegram.org",
  "telegram.me",
  "telegra.ph",
  // video
  "youtube.com",
  "youtu.be",
  "vimeo.com",
  "twitch.tv",
  "rumble.com",
  "dailymotion.com",
  // shorteners
  "bit.ly",
  "t.co",
  "tinyurl.com",
  "goo.gl",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "cutt.ly",
  "rb.gy",
  "lnkd.in",
  "shorturl.at",
  // CDNs and file hosts
  "cloudfront.net",
  "amazonaws.com",
  "akamaihd.net",
  "googleusercontent.com",
  "githubusercontent.com",
  "twimg.com",
  "imgur.com",
  "drive.google.com",
  "docs.google.com",
  "dropbox.com",
  "mega.nz",
  "github.com",
  // payments and donations
  "patreon.com",
  "monobank.ua",
  "nspk.ru",
  // app stores
  "apps.apple.com",
  "itunes.apple.com",
  "play.google.com",
  // reference, search, archives
  "wikipedia.org",
  "wikimedia.org",
  "wikidata.org",
  "google.com",
  "bing.com",
  "duckduckgo.com",
  "yandex.ru",
  "yandex.com",
  "baidu.com",
  "archive.org",
  "archive.ph",
  "archive.is",
];

/** Telegram paths that are not channels. */
const RESERVED_HANDLES = new Set([
  "joinchat",
  "addstickers",
  "addemoji",
  "addtheme",
  "addlist",
  "giftcode",
  "invoice",
  "confirmphone",
  "share",
  "proxy",
  "socks",
  "iv",
  "login",
  "setlanguage",
  "boost",
  "contact",
  "telegram",
]);

export type CandidatePlatform = "Telegram" | "Web";

export interface DiscoveryCandidate {
  /** `tg:<handle>` or the bare host: what exclusions and tombstones compare. */
  key: string;
  platform: CandidatePlatform;
  /** `@handle`, or the site's home page. */
  handle: string;
  /** Relevant posts that cite it, a repost cluster counted once. */
  citations: number;
  /** Independent citing outlets (a repost of another's text is not one). */
  outlets: number;
  /** One outlet name per independent citer. */
  citedBy: string[];
  /** Up to three citing post ids. */
  sample: string[];
}

const hostOf = (raw: string): string => {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** `a.example.com` and `example.com` are one site. */
export function sameSite(a: string, b: string): boolean {
  return !!a && !!b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));
}

/** Whether a key is one of `keys`, or for a host another name on the same site. */
export const sameKeyOrSite = (keys: Iterable<string>, key: string): boolean =>
  [...keys].some((k) =>
    key.startsWith("tg:") || k.startsWith("tg:") ? k === key : sameSite(k, key),
  );

/**
 * The first of each site, in order: `cnn.com` and `edition.cnn.com` are one outlet, and adopted in
 * one run they would be two.
 */
export function onePerSite<T extends { key: string }>(candidates: readonly T[]): T[] {
  const out: T[] = [];
  for (const c of candidates)
    if (
      !sameKeyOrSite(
        out.map((o) => o.key),
        c.key,
      )
    )
      out.push(c);
  return out;
}

export function blockedHost(host: string): boolean {
  return BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`));
}

/** A host that no public name can be: one without a dot, an address, or a private suffix. */
export const privateName = (host: string): boolean =>
  !host.includes(".") ||
  /^[\d.]+$/.test(host) ||
  /[:[]/.test(host) ||
  /\.(local|localhost|internal|lan|home|corp|intranet|test|invalid|onion)$/.test(host);

/**
 * A host worth fetching: a dotted name, not an address and not a private suffix. The loop fetches
 * what a post says, so this is also where it refuses to be pointed at the server's own network.
 * Not the opposite of `privateName`: one with an underscore, which a name server may well know, is
 * neither.
 */
export function publicHost(host: string): boolean {
  return host.length <= 253 && !privateName(host) && /^[a-z0-9.-]+$/.test(host);
}

export const telegramKey = (handle: string) => `tg:${handle.replace(/^@/, "").toLowerCase()}`;

/** The keys a source answers to: its Telegram handle, and the host of its URL. */
export function sourceKeys(s: Pick<MonitoredSource, "platform" | "handle">): string[] {
  if (s.platform === "Telegram") {
    const chan = s.handle.replace(/^@|^https?:\/\/t\.me\/(s\/)?/i, "").split("/")[0] ?? "";
    return chan ? [telegramKey(chan)] : [];
  }
  const host = hostOf(s.handle);
  return host ? [host] : [];
}

/** Links kept per post. A report links to a handful of places; a page with more is a link list. */
export const MAX_LINK_KEYS = 40;

/** A channel's handle in lower case, or null for a bot or a Telegram path that is not a channel. */
function channelHandle(raw: string): string | null {
  const handle = raw.toLowerCase();
  return RESERVED_HANDLES.has(handle) || /bot$/.test(handle) ? null : handle;
}

/**
 * Where a post's links point, as candidate keys (`tg:<handle>` or the bare host). A page keeps its
 * links in the markup and the stored text is stripped of it, so the collector keeps them apart, in
 * `RawDispatch.linksTo`. The page's own site is left out. Blocklisted hosts are kept: the blocklist
 * is read when the citations are counted, so a change to it holds for posts already stored.
 */
export function linkKeys(hrefs: Iterable<string>, pageUrl: string): string[] {
  const own = hostOf(pageUrl);
  // A feed can give an item a relative address: no base then, and the absolute links still count.
  const base = own ? pageUrl : undefined;
  const keys = new Set<string>();
  for (const href of hrefs) {
    if (keys.size >= MAX_LINK_KEYS) break;
    let u: URL;
    try {
      u = new URL(href.trim(), base);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "t.me") {
      const raw = /^\/(?:s\/)?([A-Za-z][A-Za-z0-9_]{4,31})(?:\/|$)/.exec(u.pathname)?.[1];
      const handle = raw ? channelHandle(raw) : null;
      if (handle) keys.add(telegramKey(handle));
    } else if (publicHost(host) && !sameSite(host, own)) keys.add(host);
  }
  return [...keys];
}

/**
 * Hosts the followed sources' own posts stand on. A site can move and leave its feed's address behind
 * (mil.in.ua serves articles on militarnyi.com); without this its new name looks like a new outlet, and
 * one outlet would be followed twice and count as two witnesses. Half of a source's posts, so a feed
 * that collects other people's articles claims none of them.
 */
function ownPostHosts(posts: readonly RawDispatch[], followed: ReadonlySet<string>): string[] {
  const bySource = new Map<string, { n: number; hosts: Map<string, number> }>();
  for (const d of posts) {
    if (!followed.has(d.sourceId)) continue;
    const e = bySource.get(d.sourceId) ?? { n: 0, hosts: new Map() };
    e.n++;
    const host = hostOf(d.url);
    if (host && !blockedHost(host)) e.hosts.set(host, (e.hosts.get(host) ?? 0) + 1);
    bySource.set(d.sourceId, e);
  }
  const out = new Set<string>();
  for (const { n, hosts } of bySource.values())
    for (const [host, count] of hosts) if (count >= 3 && count * 2 >= n) out.add(host);
  return [...out];
}

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;
const TME_RE = /(?:^|[^A-Za-z0-9_])t\.me\/(?:s\/)?([A-Za-z][A-Za-z0-9_]{4,31})(?![A-Za-z0-9_])/gi;
const MENTION_RE = /(?<![A-Za-z0-9_@./])@([A-Za-z][A-Za-z0-9_]{4,31})(?![A-Za-z0-9_])/g;

export interface Citations {
  channels: string[];
  hosts: string[];
}

/**
 * Channels and hosts a post's text points at. `t.me/<handle>` and `t.me/s/<handle>` count in any
 * post; an `@handle` only in a Telegram post, where it names a channel; a link's host in any post.
 */
export function extractCitations(text: string, opts: { telegram: boolean }): Citations {
  const channels = new Set<string>();
  const hosts = new Set<string>();
  const addChannel = (h: string) => {
    const handle = channelHandle(h);
    if (handle) channels.add(handle);
  };
  for (const m of text.matchAll(TME_RE)) addChannel(m[1]!);
  const urls = text.match(URL_RE) ?? [];
  for (const raw of urls) {
    const host = hostOf(raw.replace(/[.,;:!?]+$/, ""));
    if (host && host !== "t.me" && publicHost(host) && !blockedHost(host)) hosts.add(host);
  }
  if (opts.telegram) {
    const bare = text.replace(URL_RE, " ");
    for (const m of bare.matchAll(MENTION_RE)) addChannel(m[1]!);
  }
  return { channels: [...channels], hosts: [...hosts] };
}

/** What a stored post points at: in its words, and in the links it carried. */
function citationsOf(d: RawDispatch, opts: { telegram: boolean }): Citations {
  const said = extractCitations(d.text, opts);
  const channels = new Set(said.channels);
  const hosts = new Set(said.hosts);
  for (const key of d.linksTo ?? []) {
    if (key.startsWith("tg:")) channels.add(key.slice(3));
    else if (!blockedHost(key)) hosts.add(key);
  }
  return { channels: [...channels], hosts: [...hosts] };
}

/** Relevant, and not a duplicate stub: the posts whose citations count. */
export const isRelevantPost = (d: RawDispatch) =>
  d.status !== "duplicate" && (d.status === "processed" || d.outcome === "queued");

/** A source that has not earned a vote: still on probation or withdrawn, or a marker-less lookalike. */
const untrustedCiter = (s: MonitoredSource) =>
  s.discovered !== undefined && !s.discovered.confirmedAt;

/** The source's own record names the candidate (a sister channel of the same network). */
function namedInRecord(s: MonitoredSource, key: string): boolean {
  const record = `${s.name} ${s.handle} ${s.notes}`.toLowerCase();
  if (key.startsWith("tg:")) {
    const h = key.slice(3);
    return new RegExp(`(?<![a-z0-9_])@?${h}(?![a-z0-9_])|t\\.me/(s/)?${h}(?![a-z0-9_])`).test(
      record,
    );
  }
  return record.includes(key);
}

interface Cite {
  dispatch: RawDispatch;
  outlet: string;
  outletName: string;
}

/** A key the system follows already (monitored or seeded) or was told to leave alone. */
export type TakenBy = "excluded" | "followed";

export interface CandidateTally extends DiscoveryCandidate {
  /** Set only when `keepTaken` is asked for: why the loop would not consider the key. */
  taken?: TakenBy;
}

/** The part of a candidate's record the bar reads. */
export const meetsBar = (c: Pick<DiscoveryCandidate, "citations" | "outlets">) =>
  c.citations >= MIN_CITATIONS && c.outlets >= MIN_CITING_OUTLETS;

/**
 * The candidates the archive points at, best first. `excludedKeys` are keys turned down or taken
 * (see the loop); monitored sources and every seeded one are excluded here.
 *
 * Gate: at least MIN_CITATIONS relevant posts from at least MIN_CITING_OUTLETS independent
 * monitored outlets. A repost is not a second citer: posts whose text is a near-duplicate are one
 * citation, and outlets that posted such a pair are one outlet. A post that cites its own outlet,
 * or a sister channel its source record names, does not count.
 */
export function findCandidates(
  dispatches: Iterable<RawDispatch>,
  sources: readonly MonitoredSource[],
  opts: {
    now?: number;
    excludedKeys?: ReadonlySet<string>;
    seedSources?: readonly MonitoredSource[];
  },
): DiscoveryCandidate[] {
  return tallyCitations(dispatches, sources, opts)
    .filter(meetsBar)
    .sort(
      (a, b) => b.outlets - a.outlets || b.citations - a.citations || a.key.localeCompare(b.key),
    );
}

/**
 * Every key the archive cites with its counts, whether or not it meets the bar: the one place the
 * counting rules live, read by the loop (through findCandidates) and by the read-only view.
 */
export function tallyCitations(
  dispatches: Iterable<RawDispatch>,
  sources: readonly MonitoredSource[],
  opts: {
    now?: number;
    excludedKeys?: ReadonlySet<string>;
    seedSources?: readonly MonitoredSource[];
    keepTaken?: boolean;
  },
): CandidateTally[] {
  const now = opts.now ?? Date.now();
  const byId = new Map(sources.map((s) => [s.id, s]));
  const posts = [...dispatches];
  const followedKeys = [
    ...[...sources, ...(opts.seedSources ?? [])].flatMap(sourceKeys),
    ...ownPostHosts(posts, new Set(byId.keys())),
  ];
  const takenBy = (key: string): TakenBy | undefined =>
    opts.excludedKeys?.has(key)
      ? "excluded"
      : sameKeyOrSite(followedKeys, key)
        ? "followed"
        : undefined;

  const cites = new Map<
    string,
    { platform: CandidatePlatform; list: Cite[]; taken: TakenBy | undefined }
  >();
  for (const d of posts) {
    if (!isRelevantPost(d) || typeof d.text !== "string" || typeof d.sourceName !== "string")
      continue;
    const at = postTime(d);
    if (now - at > DISCOVERY_WINDOW_MS || at > now + 86_400_000) continue;
    const citer = byId.get(d.sourceId);
    // Only a source the system already follows, with a record of its own, speaks for a candidate.
    if (!citer || citer.autoSync === false || untrustedCiter(citer)) continue;
    const outlet = outletKey(d.sourceName);
    if (!outlet) continue;
    const found = citationsOf(d, { telegram: citer.platform === "Telegram" });
    const ownKeys = sourceKeys(citer);
    const ownHost = hostOf(d.url);
    const add = (key: string, platform: CandidatePlatform) => {
      const taken = takenBy(key);
      if (
        (taken && !opts.keepTaken) ||
        ownKeys.some((k) => (platform === "Web" ? sameSite(k, key) : k === key))
      )
        return;
      if (platform === "Web" && sameSite(ownHost, key)) return;
      if (namedInRecord(citer, key)) return;
      const entry = cites.get(key) ?? { platform, list: [], taken };
      entry.list.push({ dispatch: d, outlet, outletName: d.sourceName });
      cites.set(key, entry);
    };
    for (const c of found.channels) add(telegramKey(c), "Telegram");
    for (const h of found.hosts) add(h, "Web");
  }

  const out: CandidateTally[] = [];
  for (const [key, { platform, list, taken }] of cites) {
    // One citation per distinct post; near-duplicate posts are one citation, and the outlets that
    // carried the same text are one voice.
    const posts = [...new Map(list.map((c) => [c.dispatch.id, c])).values()];
    const cluster = posts.map((_, i) => i);
    const find = (i: number): number => (cluster[i] === i ? i : (cluster[i] = find(cluster[i]!)));
    const voice = new Map(posts.map((p) => [p.outlet, p.outlet]));
    const voiceOf = (o: string): string => {
      let r = o;
      while (voice.get(r) !== r) r = voice.get(r)!;
      return r;
    };
    for (let i = 0; i < posts.length; i++)
      for (let j = i + 1; j < posts.length; j++) {
        const a = posts[i]!;
        const b = posts[j]!;
        if (!isNearDuplicate(a.dispatch.contentHash ?? "", b.dispatch.contentHash ?? "")) continue;
        cluster[find(j)] = find(i);
        voice.set(voiceOf(b.outlet), voiceOf(a.outlet));
      }
    const clusters = new Map<number, Cite>();
    const voices = new Map<string, Cite>();
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i]!;
      const held = clusters.get(find(i));
      if (!held || Date.parse(p.dispatch.createdAt) > Date.parse(held.dispatch.createdAt))
        clusters.set(find(i), p);
      if (!voices.has(voiceOf(p.outlet))) voices.set(voiceOf(p.outlet), p);
    }
    const newest = [...clusters.values()].sort(
      (a, b) => Date.parse(b.dispatch.createdAt) - Date.parse(a.dispatch.createdAt),
    );
    out.push({
      key,
      platform,
      handle: platform === "Telegram" ? `@${key.slice(3)}` : `https://${key}/`,
      citations: clusters.size,
      outlets: voices.size,
      citedBy: [...voices.values()].map((v) => v.outletName).sort(),
      sample: newest.slice(0, 3).map((c) => c.dispatch.id),
      ...(taken ? { taken } : {}),
    });
  }
  return out;
}

/** The ledger events that decide what the loop leaves alone. */
export interface DiscoveryEventView {
  action: string;
  targetId: string;
  verdict?: string | undefined;
  at: string;
  after?: unknown;
}

const afterKey = (e: { after?: unknown }): string | undefined => {
  const k =
    e.after && typeof e.after === "object" ? (e.after as Record<string, unknown>)["key"] : "";
  return typeof k === "string" && k ? k : undefined;
};

/**
 * Keys the loop leaves alone: one whose adopted source an analyst removed (the list keeps no trace,
 * the ledger does), and one the fetch test turned down within DECLINE_MS. `declined` carries the
 * event so a reader can say when and why.
 */
export function discoveryExclusions(
  events: readonly DiscoveryEventView[],
  presentSourceIds: ReadonlySet<string>,
  now: number,
): { removed: Set<string>; declined: Map<string, DiscoveryEventView> } {
  const removed = new Set<string>();
  const declined = new Map<string, DiscoveryEventView>();
  for (const e of events) {
    const key = afterKey(e);
    if (!key) continue;
    if (e.action === "source_discovered" && !presentSourceIds.has(e.targetId)) removed.add(key);
    if (
      e.action === "source_discovery_withdrawn" &&
      e.verdict === "declined" &&
      now - Date.parse(e.at) < DECLINE_MS
    ) {
      const held = declined.get(key);
      if (!held || Date.parse(e.at) > Date.parse(held.at)) declined.set(key, e);
    }
  }
  return { removed, declined };
}

/** Blocklisted hosts a post's links point at, as the blocklist entry that caught each. */
export function blockedCitations(d: Pick<RawDispatch, "text" | "linksTo">): string[] {
  const out = new Set<string>();
  const written = (d.text.match(URL_RE) ?? []).map((raw) => hostOf(raw.replace(/[.,;:!?]+$/, "")));
  for (const host of [...written, ...(d.linksTo ?? [])]) {
    if (!host || host === "t.me" || !publicHost(host)) continue;
    const hit = BLOCKED_HOSTS.find((b) => host === b || host.endsWith(`.${b}`));
    if (hit) out.add(hit);
  }
  return [...out];
}

/**
 * A discovered source is on probation until the loop has confirmed it. The loop confirms at the
 * end of the probation window once it has yielded; a withdrawn one never earned trust. Identity
 * gates that count independent witnesses read this and do not count such a source.
 */
export function onProbation(s: Pick<MonitoredSource, "discovered">, now = Date.now()): boolean {
  const d = s.discovered;
  if (!d) return false;
  if (d.confirmedAt && Date.parse(d.confirmedAt) <= now) return false;
  return true;
}

/** A discovered source the loop still judges: added by it, not yet confirmed or withdrawn, still on. */
export function underProbation(s: MonitoredSource): boolean {
  const d = s.discovered;
  return !!d && !d.confirmedAt && !d.withdrawnAt && s.autoSync !== false;
}

export type ProbationVerdict =
  { action: "withdraw"; reason: string } | { action: "confirm" } | { action: "wait" };

/**
 * Zero yield turns a discovered source off, early once it has stored NO_SIGNAL_STORED posts with
 * none relevant (the Sources page's "no signal" bar), or when probation ends with none. A source
 * that yields stays; probation ending with yield confirms it.
 */
export function probationVerdict(
  s: MonitoredSource,
  y: SourceYield | undefined,
  now = Date.now(),
): ProbationVerdict {
  const d = s.discovered;
  if (!d || !underProbation(s)) return { action: "wait" };
  const stored = y?.stored ?? 0;
  const relevant = y?.relevant ?? 0;
  if (relevant === 0 && stored >= NO_SIGNAL_STORED)
    return { action: "withdraw", reason: `${stored} posts stored, none relevant` };
  if (now >= Date.parse(d.probationUntil)) {
    if (relevant === 0)
      return {
        action: "withdraw",
        reason: `probation ended with no relevant posts (${stored} stored)`,
      };
    return { action: "confirm" };
  }
  return { action: "wait" };
}

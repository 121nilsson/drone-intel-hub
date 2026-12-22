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
export const MIN_RELEVANT_POSTS = 1;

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

export function blockedHost(host: string): boolean {
  return BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`));
}

/**
 * A host worth fetching: a dotted name, not an address and not a private suffix. The loop fetches
 * what a post says, so this is also where it refuses to be pointed at the server's own network.
 */
export function publicHost(host: string): boolean {
  if (!host.includes(".") || host.length > 253) return false;
  if (/^[\d.]+$/.test(host) || host.includes(":") || host.includes("[")) return false;
  if (/\.(local|localhost|internal|lan|home|corp|intranet|test|invalid|onion)$/.test(host))
    return false;
  return /^[a-z0-9.-]+$/.test(host);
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
    const handle = h.toLowerCase();
    if (!RESERVED_HANDLES.has(handle) && !/bot$/.test(handle)) channels.add(handle);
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
  const followedKeys = [...sources, ...(opts.seedSources ?? [])].flatMap(sourceKeys);
  const takenBy = (key: string): TakenBy | undefined =>
    opts.excludedKeys?.has(key)
      ? "excluded"
      : followedKeys.some((t) =>
            key.startsWith("tg:") || t.startsWith("tg:") ? t === key : sameSite(t, key),
          )
        ? "followed"
        : undefined;

  const cites = new Map<
    string,
    { platform: CandidatePlatform; list: Cite[]; taken: TakenBy | undefined }
  >();
  for (const d of dispatches) {
    if (!isRelevantPost(d) || typeof d.text !== "string" || typeof d.sourceName !== "string")
      continue;
    const at = postTime(d);
    if (now - at > DISCOVERY_WINDOW_MS || at > now + 86_400_000) continue;
    const citer = byId.get(d.sourceId);
    // Only a source the system already follows, with a record of its own, speaks for a candidate.
    if (!citer || citer.autoSync === false || untrustedCiter(citer)) continue;
    const outlet = outletKey(d.sourceName);
    if (!outlet) continue;
    const found = extractCitations(d.text, { telegram: citer.platform === "Telegram" });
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
export function blockedCitations(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.match(URL_RE) ?? []) {
    const host = hostOf(raw.replace(/[.,;:!?]+$/, ""));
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

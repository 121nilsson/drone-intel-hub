import { attributedOrigins, type OriginResolver } from "@/entities/dispatch/attribution";
import {
  bitsApart,
  DUPLICATE_TOLERANCE,
  fingerprintBits,
  type FingerprintBits,
} from "@/entities/dispatch/simhash";
import { finish } from "@/lib/steps";
import { outletKey } from "./outlet-record";

/**
 * Channels that habitually carry each other's text. The archive shows it: a "duplicate" stub points
 * at the post it copies, near-identical content hashes recur, and posts name the outlet they take
 * from. Counted per ordered pair over a window, outlet A is an echo of outlet B when enough of A's
 * stored posts are copies of or attributions to B. Two channels of one network are one witness
 * wherever the catalogue counts independent sources (verification-sources.ts), so coordinated
 * channels cannot write an alias, a merge or a variant relation into the catalogue between them.
 *
 * Pure. The archive read is the caller's; this takes the window's posts.
 */

/** The window the shares are counted over. */
export const ECHO_WINDOW_DAYS = 90;
/** The share of A's stored posts that must be echoes of B... */
export const ECHO_MIN_SHARE = 0.3;
/** ...with at least this many such posts, so one reposted day is not a network. */
export const ECHO_MIN_POSTS = 10;
/** A repost follows its original within days; older hashes are not compared. */
const REPOST_WINDOW_MS = 3 * 86_400_000;

/** One stored post, as much of it as the echo count reads. */
export interface EchoPost {
  id: string;
  /** The outlet's name as stored on the post. */
  outlet: string;
  status: string;
  duplicateOf?: string | null | undefined;
  contentHash?: string | null | undefined;
  createdAt: string;
  /** The text, or the ends of it: attribution cues sit in the opening line or the closing credit. */
  text: string;
}

/** A is an echo of B: `shared` of A's `total` stored posts in `windowDays` days copy or cite B. */
export interface EchoLink {
  echo: string;
  of: string;
  shared: number;
  total: number;
  share: number;
  windowDays: number;
}

export interface EchoNetwork {
  /** The smallest outlet key of the network, stable across runs. */
  id: string;
  outlets: string[];
  links: EchoLink[];
}

export interface EchoSnapshot {
  at: string;
  windowDays: number;
  posts: number;
  /** Every pair that clears the bar. */
  links: EchoLink[];
  networks: EchoNetwork[];
  /** An outlet key to a name seen for it. */
  names: Record<string, string>;
}

/** Outlet key to network id, for the outlets that are in one. */
export function networkIndex(networks: readonly EchoNetwork[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const n of networks) for (const o of n.outlets) index.set(o, n.id);
  return index;
}

export interface EchoOptions {
  at?: string;
  resolver?: OriginResolver;
  windowDays?: number;
  onPair?: (link: EchoLink) => void;
}

export const echoNetworks = (posts: readonly EchoPost[], opts: EchoOptions = {}): EchoSnapshot =>
  finish(echoSteps(posts, opts));

/** Posts read in one step of `echoSteps`: the whole archive took over a second on 2026-12-31. */
const STEP_POSTS = 2_000;

/** `echoNetworks` in steps, for a server that must answer others in between. */
export function* echoSteps(
  posts: readonly EchoPost[],
  opts: EchoOptions = {},
): Generator<void, EchoSnapshot> {
  const windowDays = opts.windowDays ?? ECHO_WINDOW_DAYS;
  const sorted = [...posts].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const byId = new Map(sorted.map((p) => [p.id, p]));
  const keyOf = (p: EchoPost) => outletKey(p.outlet);
  const names: Record<string, string> = {};
  const totals = new Map<string, number>();
  const shared = new Map<string, number>();

  // Every post is compared with those of the three days before it, millions of pairs over the
  // window, so a hash is read into its bits once and not once per pair.
  const hashed: { key: string; bits: FingerprintBits; at: number }[] = [];
  let from = 0;
  for (const [i, p] of sorted.entries()) {
    if (i % STEP_POSTS === STEP_POSTS - 1) yield;
    const a = keyOf(p);
    if (!a) continue;
    names[a] ??= p.outlet;
    totals.set(a, (totals.get(a) ?? 0) + 1);
    const echoOf = new Set<string>();

    const original = p.duplicateOf ? byId.get(p.duplicateOf) : undefined;
    if (p.status === "duplicate" && original) echoOf.add(keyOf(original));

    const at = Date.parse(p.createdAt);
    const bits = p.contentHash ? fingerprintBits(p.contentHash) : null;
    if (bits) {
      while (from < hashed.length && at - hashed[from]!.at > REPOST_WINDOW_MS) from++;
      for (let i = from; i < hashed.length; i++) {
        const q = hashed[i]!;
        if (q.key !== a && bitsApart(bits, q.bits) <= DUPLICATE_TOLERANCE) echoOf.add(q.key);
      }
      hashed.push({ key: a, bits, at });
    }

    for (const o of attributedOrigins(p.text, p.outlet, opts.resolver)) echoOf.add(o);
    echoOf.delete(a);
    for (const b of echoOf) {
      const k = `${a}\u0000${b}`;
      shared.set(k, (shared.get(k) ?? 0) + 1);
    }
  }

  const links: EchoLink[] = [];
  for (const [k, n] of shared) {
    const [echo, of] = k.split("\u0000") as [string, string];
    const total = totals.get(echo) ?? 0;
    if (total > 0) opts.onPair?.({ echo, of, shared: n, total, share: n / total, windowDays });
    if (n >= ECHO_MIN_POSTS && total > 0 && n / total >= ECHO_MIN_SHARE)
      links.push({ echo, of, shared: n, total, share: n / total, windowDays });
  }
  links.sort((x, y) => y.share - x.share || x.echo.localeCompare(y.echo));

  // Networks are the connected components of the relation, whichever side is the echo.
  const parent = new Map<string, string>();
  const root = (x: string): string => {
    let r = x;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!;
    return r;
  };
  for (const l of links) parent.set(root(l.echo), root(l.of));
  const members = new Map<string, Set<string>>();
  for (const l of links)
    for (const o of [l.echo, l.of]) {
      const r = root(o);
      (members.get(r) ?? members.set(r, new Set()).get(r)!).add(o);
    }
  const networks = [...members.values()].map((set): EchoNetwork => {
    const outlets = [...set].sort();
    return {
      id: outlets[0]!,
      outlets,
      links: links.filter((l) => set.has(l.echo) && set.has(l.of)),
    };
  });
  networks.sort((a, b) => b.outlets.length - a.outlets.length || a.id.localeCompare(b.id));

  return {
    at: opts.at ?? new Date().toISOString(),
    windowDays,
    posts: posts.length,
    links,
    networks,
    names,
  };
}

import { postTime } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  DECLINE_MS,
  MIN_CITATIONS,
  MIN_CITING_OUTLETS,
  blockedCitations,
  discoveryExclusions,
  isRelevantPost,
  meetsBar,
  sourceKeys,
  tallyCitations,
  DISCOVERY_WINDOW_MS,
  type DiscoveryEventView,
} from "@/entities/source/discovery";
import { outletKey } from "@/entities/source/outlet-record";
import type { MonitoredSource } from "@/entities/source/types";

/**
 * What source discovery has considered, read off stored posts, sources and ledger events with no
 * fetch and no write. The counting rules are the loop's own (`tallyCitations`, `meetsBar`,
 * `discoveryExclusions`); this file only says in words where each candidate stands.
 */

export type CandidateState =
  | "on_probation"
  | "confirmed"
  | "withdrawn"
  | "removed"
  | "declined"
  | "blocked"
  | "below_bar"
  | "meets_bar";

export interface CandidateRow {
  key: string;
  platform: "Telegram" | "Web";
  handle: string;
  state: CandidateState;
  /** The state in words, with the date or the shortfall. */
  detail: string;
  /** Relevant posts that cite it in the window, a repost cluster counted once. */
  citations: number;
  /** Independent monitored outlets that cite it. */
  outlets: number;
  citedBy: string[];
  /** Shown without "show all": adopted, turned down, meets the bar or one step from it. */
  headline: boolean;
}

export interface DiscoveryView {
  bar: { citations: number; outlets: number };
  rows: CandidateRow[];
  /** Rows before the cap. */
  total: number;
}

export const DISCOVERY_VIEW_CAP = 60;

const date = (iso: string) => iso.slice(0, 10);

/** Citations and outlets still missing from the bar, as words; empty when it is met. */
function shortfall(citations: number, outlets: number): string {
  const parts: string[] = [];
  if (citations < MIN_CITATIONS) parts.push(`${citations} of ${MIN_CITATIONS} citations`);
  if (outlets < MIN_CITING_OUTLETS) parts.push(`${outlets} of ${MIN_CITING_OUTLETS} outlets`);
  return parts.join(", ");
}

const missing = (citations: number, outlets: number) =>
  Math.max(0, MIN_CITATIONS - citations) + Math.max(0, MIN_CITING_OUTLETS - outlets);

const RANK: Record<CandidateState, number> = {
  meets_bar: 0,
  on_probation: 1,
  declined: 2,
  withdrawn: 3,
  confirmed: 4,
  below_bar: 5,
  removed: 6,
  blocked: 7,
};

export function discoveryView(input: {
  dispatches: Iterable<RawDispatch>;
  sources: readonly MonitoredSource[];
  seedSources?: readonly MonitoredSource[];
  events: readonly DiscoveryEventView[];
  now: number;
}): DiscoveryView {
  const { sources, now } = input;
  const posts = [...input.dispatches];
  const present = new Set(sources.map((s) => s.id));
  const { removed, declined } = discoveryExclusions(input.events, present, now);
  // Taken keys are kept so an adopted or seeded one can be told apart from one never considered.
  const tally = tallyCitations(posts, sources, {
    now,
    seedSources: input.seedSources ?? [],
    keepTaken: true,
  });
  const byKey = new Map(tally.map((c) => [c.key, c]));
  const rows = new Map<string, CandidateRow>();

  // Sources the loop added: their own record says where they stand.
  for (const s of sources) {
    const d = s.discovered;
    if (!d) continue;
    const key = sourceKeys(s)[0] ?? s.id;
    const seen = byKey.get(key);
    const state: CandidateState = d.withdrawnAt
      ? "withdrawn"
      : d.confirmedAt
        ? "confirmed"
        : "on_probation";
    const detail =
      state === "withdrawn"
        ? `withdrawn ${date(d.withdrawnAt!)}: ${d.withdrawnReason ?? "no relevant posts"}`
        : state === "confirmed"
          ? `adopted, confirmed ${date(d.confirmedAt!)}`
          : `adopted, on probation until ${date(d.probationUntil)}`;
    rows.set(key, {
      key,
      platform: s.platform === "Telegram" ? "Telegram" : "Web",
      handle: s.platform === "Telegram" ? `@${key.replace(/^tg:/, "")}` : `https://${key}/`,
      state,
      detail,
      citations: seen?.citations ?? d.citations,
      outlets: seen?.outlets ?? d.citedBy.length,
      citedBy: seen?.citedBy ?? d.citedBy,
      headline: true,
    });
  }

  for (const c of tally) {
    if (rows.has(c.key)) continue;
    const base = {
      key: c.key,
      platform: c.platform,
      handle: c.handle,
      citations: c.citations,
      outlets: c.outlets,
      citedBy: c.citedBy,
    };
    const dec = declined.get(c.key);
    if (removed.has(c.key)) {
      rows.set(c.key, {
        ...base,
        state: "removed",
        detail: "adopted, then removed by an analyst: never added again",
        headline: false,
      });
    } else if (dec) {
      const reason =
        dec.after && typeof dec.after === "object"
          ? String((dec.after as Record<string, unknown>)["reason"] ?? "")
          : "";
      const retry = new Date(Date.parse(dec.at) + DECLINE_MS).toISOString();
      rows.set(c.key, {
        ...base,
        state: "declined",
        detail:
          `failed its fetch test ${date(dec.at)}${reason ? `: ${reason}` : ""}; ` +
          `tried again from ${date(retry)}`,
        headline: true,
      });
    } else if (c.taken === "followed") {
      // Already a monitored or seeded source that did not come from this loop: not a candidate.
    } else if (meetsBar(c)) {
      rows.set(c.key, {
        ...base,
        state: "meets_bar",
        detail: "meets the bar; waits for the next run's fetch test",
        headline: true,
      });
    } else {
      rows.set(c.key, {
        ...base,
        state: "below_bar",
        detail: `below the bar: ${shortfall(c.citations, c.outlets)}`,
        headline: missing(c.citations, c.outlets) <= 1,
      });
    }
  }

  // A removed adoption nobody cites any more still belongs to the record.
  for (const key of removed) {
    if (rows.has(key)) continue;
    rows.set(key, {
      key,
      platform: key.startsWith("tg:") ? "Telegram" : "Web",
      handle: key.startsWith("tg:") ? `@${key.slice(3)}` : `https://${key}/`,
      state: "removed",
      detail: "adopted, then removed by an analyst: never added again",
      citations: 0,
      outlets: 0,
      citedBy: [],
      headline: false,
    });
  }
  for (const [key, dec] of declined) {
    if (rows.has(key)) continue;
    rows.set(key, {
      key,
      platform: key.startsWith("tg:") ? "Telegram" : "Web",
      handle: key.startsWith("tg:") ? `@${key.slice(3)}` : `https://${key}/`,
      state: "declined",
      detail: `failed its fetch test ${date(dec.at)}; tried again from ${date(new Date(Date.parse(dec.at) + DECLINE_MS).toISOString())}`,
      citations: 0,
      outlets: 0,
      citedBy: [],
      headline: true,
    });
  }

  // Hosts the blocklist keeps out: counted from the same relevant posts, by outlet.
  const blocked = new Map<string, { posts: number; outlets: Map<string, string> }>();
  for (const d of posts) {
    if (!isRelevantPost(d) || typeof d.text !== "string" || typeof d.sourceName !== "string")
      continue;
    const at = postTime(d);
    if (now - at > DISCOVERY_WINDOW_MS || at > now + 86_400_000) continue;
    for (const host of blockedCitations(d.text)) {
      const e = blocked.get(host) ?? { posts: 0, outlets: new Map() };
      e.posts++;
      const k = outletKey(d.sourceName);
      if (k) e.outlets.set(k, d.sourceName);
      blocked.set(host, e);
    }
  }
  for (const [host, e] of blocked)
    rows.set(`blocked:${host}`, {
      key: host,
      platform: "Web",
      handle: `https://${host}/`,
      state: "blocked",
      detail: "on the blocklist (platform, link shortener, file host or reference site)",
      citations: e.posts,
      outlets: e.outlets.size,
      citedBy: [...e.outlets.values()].sort(),
      headline: false,
    });

  const all = [...rows.values()].sort(
    (a, b) =>
      RANK[a.state] - RANK[b.state] ||
      b.outlets - a.outlets ||
      b.citations - a.citations ||
      a.key.localeCompare(b.key),
  );
  return {
    bar: { citations: MIN_CITATIONS, outlets: MIN_CITING_OUTLETS },
    rows: all.slice(0, DISCOVERY_VIEW_CAP),
    total: all.length,
  };
}

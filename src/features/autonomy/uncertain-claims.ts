import {
  ANALYST_SOURCE,
  claimCounts,
  claimGrade,
  fromImage,
  heldForItsFigure,
  kindHolds,
  readerObjects,
  isSearchOnly,
  voteClosed,
} from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import {
  HEADLINE_MEASURES,
  headlineMeasures,
  inCatalogueScope,
} from "@/entities/drone/headline-count";
import { claimDayText } from "@/entities/drone/claim-day";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { effectiveVerdict } from "@/entities/drone/verification-check";

/**
 * What the claims the deterministic checks could not settle wait for, and which of them would change
 * most if they were settled. No claim waits for a person: each reason names the loop, or the kind of
 * source, that settles it. Pure.
 */

export type Wait =
  | "ruled"
  | "confirmed"
  | "objected"
  | "vote"
  | "vote_closed"
  | "challenger"
  | "to_read"
  | "image_vote"
  | "not_a_figure"
  | "another_source"
  | "no_post";

export const WAIT: Record<Wait, { label: string; what: string; settled: boolean }> = {
  confirmed: {
    label: "Confirmed by a reader",
    what: "The second reader, or the image reader, found it in the post and holds a vote there. It counts as confirmed",
    settled: true,
  },
  objected: {
    label: "Taken out by a reader",
    what: "The second reader contradicted it, quoting the post, and holds an objection there. Shown, not counted",
    settled: true,
  },
  ruled: {
    label: "Ruled on or corrected",
    what: "An analyst gave a verdict, or the figure's unit was corrected. Either outranks the check",
    settled: true,
  },
  vote: {
    label: "Waits for the reader's vote",
    what: "The second reader found it in the post, but its controls have not earned it a vote for this kind of figure in this language. It is confirmed when they do",
    settled: false,
  },
  vote_closed: {
    label: "The reader's vote is not let through",
    what: "The sentence names another system and not this one. The second reader says the figure is this system's, and that confirms nothing until a blind reading of such claims and its record on that kind of error allow it, and its controls have earned it a vote for this kind of figure. A new post that states the figure settles it too",
    settled: false,
  },
  to_read: {
    label: "Waits to be read",
    what: "The second reader has not read its post yet. It reads every hour, within its daily ceiling. Where the sentence names another system and not this one, the reading can take the figure out but not confirm it",
    settled: false,
  },
  challenger: {
    label: "Waits for the challenger",
    what: "The second reader contradicted it without an objection of its own. A model of a third family reads the same post blind",
    settled: false,
  },
  image_vote: {
    label: "Waits for the image reader's vote",
    what: "The figure is only in text read from a picture, and the image reader's controls have not earned it a vote",
    settled: false,
  },
  not_a_figure: {
    label: "Not a figure for the system",
    what: "The report gives no number, or counts an order, a delivery or a programme, states a plan or tells of one flight, gives the figure to something the system carries, or is about another system of the same name. No reader's vote changes that. A new post that states the figure settles it",
    settled: false,
  },
  another_source: {
    label: "Waits for another source",
    what: "The second reader could not find it in the post, could not say, or may be the model that extracted it, or the figure is from a page only our own search found. A new post that states the figure settles it",
    settled: false,
  },
  no_post: {
    label: "Has no stored post",
    what: "Reference entries and claims whose post is gone cannot be read again. A new post that states the figure settles it",
    settled: false,
  },
};

/** What one uncertain claim waits for. Only meaningful for a claim whose state is uncertain. */
export function waitOf(c: SpecClaim): Wait {
  if (c.review || c.autoCorrection?.applied) return "ruled";
  if (claimGrade(c) === "confirmed") return "confirmed";
  if (kindHolds(c)) return "not_a_figure";
  // No reader's vote confirms a page only our own search knows.
  if (isSearchOnly(c)) return "another_source";
  if (readerObjects(c)) return "objected";
  if (fromImage(c)) return "image_vote";
  if (heldForItsFigure(c)) return "not_a_figure";
  const e = c.entailment;
  if (!e) return c.sourceId ? "to_read" : "no_post";
  if (e.independence === "checked") {
    if (e.verdict === "supported") return voteClosed(c) ? "vote_closed" : "vote";
    if (e.verdict === "contradicted" && e.span) return "challenger";
  }
  return "another_source";
}

const isMachine = (c: SpecClaim) => c.source !== ANALYST_SOURCE && c.extractionEngine !== "analyst";

export interface WaitCount {
  wait: Wait;
  n: number;
}

/** The uncertain claims by what they wait for, the ones still waiting first, most first. */
export function uncertainWaits(drones: readonly Drone[]): WaitCount[] {
  const n = new Map<Wait, number>();
  for (const d of drones)
    for (const s of d.specs)
      for (const c of s.claims) {
        if (c.verification?.state !== "uncertain" || !isMachine(c)) continue;
        const w = waitOf(c);
        n.set(w, (n.get(w) ?? 0) + 1);
      }
  return [...n]
    .map(([wait, count]) => ({ wait, n: count }))
    .sort((a, b) => Number(WAIT[a.wait].settled) - Number(WAIT[b.wait].settled) || b.n - a.n);
}

export interface OpenClaim {
  key: string;
  droneId: string;
  droneName: string;
  specLabel: string;
  /** Empty for a rejected claim, whose figure is never shown as one. */
  value: string;
  source: string;
  date: string;
  state: "uncertain" | "rejected";
  /** Why the checks did not pass it. */
  why?: string;
  /** What settling it changes. */
  effect: string;
  /** Absent for a rejected claim, which waits for nothing. */
  wait?: Wait;
  /** Posts that say anything about the system: how much it is written about. */
  posts: number;
}

/** The figure is worked out only for the claims that are shown. */
type Ranked = OpenClaim & { rank: number; figure: () => string };

/**
 * One claim as the spec table prints it, unit included. Without a unit evidenced in its text the
 * value says so, never the attribute's unit as if the report had stated it.
 */
function claimFigure(spec: SpecAttribute, c: SpecClaim): string {
  const { display } = consensus({ ...spec, claims: [c] });
  return /\d/.test(display) ? display : `${String(c.value)} (unit not evidenced)`;
}

const checkOf = (c: SpecClaim) =>
  c.verification?.checks.find((k) => k.verdict === "fail") ??
  c.verification?.checks.find((k) => effectiveVerdict(k) === "uncertain" && k.applicable);

/**
 * The claims whose settling would change most, one per system: first the ones that would give a
 * system its first confirmed headline figure, then the ones that would confirm a headline measure
 * nothing else confirms, then a rejected figure that is the only one a system has for a headline
 * measure. Within each, the systems most written about first.
 */
export function claimsWithMostEffect(drones: readonly Drone[], limit: number): OpenClaim[] {
  const found: Ranked[] = [];
  for (const d of drones) {
    if (!inCatalogueScope(d)) continue;
    const { held, confirmed } = headlineMeasures(d);
    let best: Ranked | undefined;
    for (const s of d.specs) {
      const semantic = attributeSemantic(s);
      if (!HEADLINE_MEASURES.has(semantic) || confirmed.has(semantic)) continue;
      s.claims.forEach((c, i) => {
        const state = c.verification?.state;
        if (!isMachine(c) || (state !== "uncertain" && state !== "rejected")) return;
        const wait = state === "uncertain" ? waitOf(c) : undefined;
        // Settled already, or out of the count by a ruling: nothing here is open.
        if (wait ? WAIT[wait].settled || !claimCounts(c) : c.review) return;
        const rank = state === "rejected" ? (held.has(semantic) ? 3 : 2) : confirmed.size ? 1 : 0;
        if (rank === 3 || (best && best.rank <= rank)) return;
        const check = checkOf(c);
        best = {
          rank,
          figure: () => (state === "rejected" ? "" : claimFigure(s, c)),
          key: `${d.id}|${s.key}|${c.id ?? i}`,
          droneId: d.id,
          droneName: d.name,
          specLabel: s.label,
          value: "",
          source: c.source,
          date: claimDayText(c),
          state,
          ...(check?.detail ? { why: check.detail } : {}),
          effect:
            rank === 0
              ? "Its first confirmed headline figure"
              : rank === 1
                ? "Confirms a measure nothing else does"
                : "The only figure for this measure; not counted",
          ...(wait ? { wait } : {}),
          posts: 0,
        };
      });
    }
    if (best)
      found.push({
        ...best,
        posts: new Set(d.specs.flatMap((s) => s.claims.map((c) => c.sourceId ?? c.source))).size,
      });
  }
  return found
    .sort((a, b) => a.rank - b.rank || b.posts - a.posts || a.droneName.localeCompare(b.droneName))
    .slice(0, limit)
    .map(({ rank: _rank, figure, ...claim }) => ({ ...claim, value: figure() }));
}

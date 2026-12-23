import { claimCounts, claimGrade } from "@/entities/drone/claim-review";
import { consensus, type Consensus } from "@/entities/drone/consensus";
import {
  HEADLINE_ORDER_BY_KIND,
  headlineKind,
  isHardwareFigure,
} from "@/entities/drone/headline-figure";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { readTime } from "@/entities/dispatch/post-time";
import { distinctOutlets } from "@/features/briefing/outlets";
import { isReferenceClaim } from "@/features/briefing/reference";

/**
 * What a week's reports changed in what we know: per system and attribute, the figure before the
 * week and the figure now. Both are the consensus the dossier shows, so a rejected claim is in
 * neither. Pure.
 *
 * A figure is placed in time by when its report was published, never by when it was read: a post
 * read again gets a new reading date, and half of what was read in a week is older than the week.
 */

/** A window of time in epoch ms, `to` left out of it. */
export interface Span {
  from: number;
  to: number;
}

/**
 * - `first`: there was no figure for the attribute.
 * - `changed`: the figure is another one.
 * - `confirmed`, `disputed`, `settled`: the same figure, with another standing.
 */
export type FigureChangeKind = "first" | "changed" | "confirmed" | "disputed" | "settled";

export interface FigureChange {
  /** Stable for React: system and attribute. */
  key: string;
  drone: Drone;
  spec: SpecAttribute;
  kind: FigureChangeKind;
  /** The figure before the week; absent when there was none. */
  was?: { figure: string; unconfirmed: boolean };
  now: string;
  unconfirmed: boolean;
  disputed: boolean;
  /** The outlets that reported it this week, newest first. */
  outlets: string[];
  /** The posts behind it this week. */
  postIds: string[];
  /** When the newest of them was published, epoch ms. */
  latest: number;
  /** The best known figure of a system that had none at all before the week. */
  firstOfSystem: boolean;
  /** Outside what any system can do, by the bounds in auto-correction.ts, and still counted. */
  implausible: boolean;
}

export interface WeekFigures {
  /** What matters most first; an implausible figure last. */
  rows: FigureChange[];
  /** Attributes the week's reports only repeated. */
  repeated: number;
  leftOut: {
    /** Claims the checks rejected, and those of them that are outside the bounds. */
    rejected: number;
    implausible: number;
    /** Attributes that say nothing of what the system can do: orders, prices, event counts. */
    notHardware: number;
    /** Attributes whose reports give no unit, so no figure can be told. */
    noUnit: number;
  };
}

/** What stood at one time: the consensus of its claims, and whether anything confirms it. */
interface Standing {
  figure: Consensus;
  unconfirmed: boolean;
}

function standing(spec: SpecAttribute, claims: SpecClaim[]): Standing {
  // A claim nothing has looked at yet is no more confirmed than one the checks could not settle,
  // the same rule as evidence.ts.
  const sure = claims.some((c) => claimCounts(c) && claimGrade(c) === "confirmed");
  return { figure: consensus({ ...spec, claims }), unconfirmed: !sure };
}

const hasFigure = (s: Standing) => /\d/.test(s.figure.display);

/** Two figures this close are one figure, rounded or converted ("54.86 m" and "55 m"). */
const ROUNDING = 0.01;

function sameFigure(a: Consensus, b: Consensus): boolean {
  if (a.display === b.display) return true;
  if (a.median === undefined || b.median === undefined) return false;
  if (/[≥≤]/.test(a.display + b.display)) return false;
  const size = Math.max(Math.abs(a.median), Math.abs(b.median));
  return Math.abs(a.median - b.median) <= size * ROUNDING;
}

function kindOf(was: Standing, now: Standing): FigureChangeKind | null {
  if (!hasFigure(was)) return "first";
  if (!sameFigure(was.figure, now.figure)) return "changed";
  if (was.unconfirmed && !now.unconfirmed) return "confirmed";
  if (!was.figure.disputed && now.figure.disputed) return "disputed";
  if (was.figure.disputed && !now.figure.disputed) return "settled";
  return null;
}

/**
 * When the report behind a claim was published. A claim that names a post neither the page nor the
 * claim itself can date is older than the posts at hand, so it has no time and counts as old. One
 * that names no post has only its own date.
 */
export function claimTimeIn(
  claim: Pick<SpecClaim, "sourceId" | "publishedAt" | "date">,
  postAt: ReadonlyMap<string, number>,
): number | undefined {
  const at = postAt.get(claim.sourceId ?? "") ?? readTime(claim.publishedAt);
  return at ?? (claim.sourceId ? undefined : readTime(claim.date));
}

export function weekFigures(
  drones: readonly Drone[],
  postAt: ReadonlyMap<string, number>,
  { from, to }: Span,
): WeekFigures {
  const rows: FigureChange[] = [];
  let repeated = 0;
  const leftOut = { rejected: 0, implausible: 0, notHardware: 0, noUnit: 0 };
  for (const drone of drones) {
    const mine: { row: FigureChange; rank: number }[] = [];
    let knownBefore = false;
    const order = HEADLINE_ORDER_BY_KIND[headlineKind(drone)];
    const timed = drone.specs.map((spec) => ({
      spec,
      claims: spec.claims.map((claim) => ({ claim, at: claimTimeIn(claim, postAt) })),
    }));
    const isFresh = (x: { claim: SpecClaim; at: number | undefined }) =>
      x.at !== undefined &&
      x.at >= from &&
      x.at < to &&
      !isReferenceClaim(x.claim) &&
      // Only figures: "Range: long-range" is a wording, not a value.
      /\d/.test(String(x.claim.value));
    if (!timed.some((s) => s.claims.some(isFresh))) continue;
    for (const { spec, claims } of timed) {
      const semantic = attributeSemantic(spec);
      const upTo = claims.filter((x) => x.at === undefined || x.at < to);
      const fresh = upTo.filter(isFresh);
      const older = upTo.filter((x) => !fresh.includes(x)).map((x) => x.claim);
      const hardware = isHardwareFigure(spec, semantic);
      const was = standing(spec, older);
      if (hardware && hasFigure(was)) knownBefore = true;
      if (!fresh.length) continue;
      if (!hardware) {
        leftOut.notHardware++;
        continue;
      }
      const counted = fresh.filter((x) => claimCounts(x.claim));
      for (const { claim } of fresh)
        if (!claimCounts(claim)) {
          leftOut.rejected++;
          if (claim.autoCorrection?.kind === "implausible") leftOut.implausible++;
        }
      if (!counted.length) continue;
      const now = standing(
        spec,
        upTo.map((x) => x.claim),
      );
      if (!hasFigure(now)) {
        leftOut.noUnit++;
        continue;
      }
      const kind = kindOf(was, now);
      if (!kind) {
        repeated++;
        continue;
      }
      counted.sort((a, b) => b.at! - a.at!);
      const rank = order.indexOf(semantic);
      mine.push({
        rank: rank === -1 ? order.length : rank,
        row: {
          key: `${drone.id}|${semantic}|${spec.key}|${spec.scope ?? ""}`,
          drone,
          spec,
          kind,
          ...(hasFigure(was)
            ? { was: { figure: was.figure.display, unconfirmed: was.unconfirmed } }
            : {}),
          now: now.figure.display,
          unconfirmed: now.unconfirmed,
          disputed: now.figure.disputed,
          outlets: distinctOutlets(counted.map((x) => x.claim.source)),
          postIds: [...new Set(counted.flatMap((x) => x.claim.sourceId ?? []))],
          latest: counted[0]!.at!,
          firstOfSystem: false,
          implausible: counted.some((x) => x.claim.autoCorrection?.kind === "implausible"),
        },
      });
    }
    if (!knownBefore && mine.length) {
      // A confirmed figure speaks for a new system before an unconfirmed one of a better rank.
      const best = mine.reduce((a, b) =>
        Number(b.row.unconfirmed) - Number(a.row.unconfirmed) < 0 ||
        (b.row.unconfirmed === a.row.unconfirmed && b.rank < a.rank)
          ? b
          : a,
      );
      best.row.firstOfSystem = true;
    }
    rows.push(...mine.map((x) => x.row));
  }
  const weight = (r: FigureChange) =>
    (r.implausible ? 4 : 0) +
    (r.unconfirmed ? 2 : 0) +
    (r.kind === "first" && !r.firstOfSystem ? 1 : 0);
  rows.sort(
    (a, b) =>
      weight(a) - weight(b) ||
      b.outlets.length - a.outlets.length ||
      b.latest - a.latest ||
      a.key.localeCompare(b.key),
  );
  return { rows, repeated, leftOut };
}

/** How many of the rows stand confirmed; an implausible one is in neither number. */
export function figureCounts(rows: readonly FigureChange[]): {
  confirmed: number;
  unconfirmed: number;
} {
  const plausible = rows.filter((r) => !r.implausible);
  const unconfirmed = plausible.filter((r) => r.unconfirmed).length;
  return { confirmed: plausible.length - unconfirmed, unconfirmed };
}

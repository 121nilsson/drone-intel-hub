import { claimGrade } from "./claim-review";
import { attributeSemantic } from "./spec-engine";
import type { Drone } from "./types";

/**
 * How many systems have a figure that says what they can do, and how many of those are confirmed:
 * the number the work is held against (AGENTS.md, "What limits the catalogue"). One definition for
 * the Engine health page and `scripts/scoreboard.ts`, so the page and the measurement agree.
 *
 * Narrower than `evidenceOf`, which counts every hardware figure a system has: a frequency or a
 * motor's power is a figure of the system, but it does not say how far or how long it flies.
 */
export const HEADLINE_MEASURES: ReadonlySet<string> = new Set([
  "range.max",
  "speed.max",
  "endurance.flight",
  "payload.capacity",
  "payload.warhead",
  "weight.launch",
  "weight.mtow",
  "dimension.wingspan",
  "dimension.length",
  "altitude.max",
  "altitude.service_ceiling",
  "range.engagement",
  "range.detection",
]);

/** The systems the catalogue is about: unmanned, counter-drone or not yet classed, merged ones once. */
export const inCatalogueScope = (d: Pick<Drone, "scope" | "mergedInto">): boolean =>
  d.scope !== "other" && !d.mergedInto;

/** The headline measures a system holds a figure for that no check rejected, and the confirmed ones. */
export function headlineMeasures(d: Pick<Drone, "specs">): {
  held: Set<string>;
  confirmed: Set<string>;
} {
  const held = new Set<string>();
  const confirmed = new Set<string>();
  for (const s of d.specs) {
    const semantic = attributeSemantic(s);
    if (!HEADLINE_MEASURES.has(semantic)) continue;
    for (const c of s.claims) {
      if (c.verification?.state === "rejected") continue;
      held.add(semantic);
      if (claimGrade(c) === "confirmed") confirmed.add(semantic);
    }
  }
  return { held, confirmed };
}

export interface HeadlineCount {
  systems: number;
  /** Systems with at least one headline figure, confirmed or not. */
  withFigure: number;
  confirmed: number;
  /**
   * The same among the systems known to be unmanned or counter-drone. Shown beside the count of all:
   * classing what is neither shrinks `systems`, and that must not read as knowing more.
   */
  scoped: { systems: number; confirmed: number };
}

export function headlineCount(drones: readonly Drone[]): HeadlineCount {
  const n: HeadlineCount = {
    systems: 0,
    withFigure: 0,
    confirmed: 0,
    scoped: { systems: 0, confirmed: 0 },
  };
  for (const d of drones) {
    if (!inCatalogueScope(d)) continue;
    n.systems++;
    const { held, confirmed } = headlineMeasures(d);
    if (held.size) n.withFigure++;
    if (confirmed.size) n.confirmed++;
    if (!d.scope) continue;
    n.scoped.systems++;
    if (confirmed.size) n.scoped.confirmed++;
  }
  return n;
}

/** The count as it stood at an earlier sample. */
export interface HeadlinePoint {
  at: number;
  confirmed: number;
  systems: number;
}

const DAY = 86_400_000;
/** What today is held against: a week back, or the oldest sample while there is less. */
const COMPARE_DAYS = 7;

/** Today's count against an earlier one, in a sentence; says so while there is nothing to compare. */
export function headlineTrend(now: HeadlineCount, points: readonly HeadlinePoint[], at: number) {
  const old = [...points].sort((a, b) => a.at - b.at).filter((p) => p.at <= at - DAY);
  const before = old.filter((p) => p.at <= at - COMPARE_DAYS * DAY).at(-1) ?? old[0];
  if (!before)
    return "The count is stored every hour from now on; the first comparison shows after a day.";
  const day = new Date(before.at).toISOString().slice(0, 10);
  const then = `${before.confirmed.toLocaleString("en-US")} of ${before.systems.toLocaleString("en-US")}`;
  const change = now.confirmed - before.confirmed;
  if (!change) return `The same as on ${day}, when it was ${then}.`;
  return `${Math.abs(change).toLocaleString("en-US")} ${change > 0 ? "more" : "fewer"} than on ${day}, when it was ${then}.`;
}

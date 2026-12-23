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
}

export function headlineCount(drones: readonly Drone[]): HeadlineCount {
  const n: HeadlineCount = { systems: 0, withFigure: 0, confirmed: 0 };
  for (const d of drones) {
    if (!inCatalogueScope(d)) continue;
    n.systems++;
    const { held, confirmed } = headlineMeasures(d);
    if (held.size) n.withFigure++;
    if (confirmed.size) n.confirmed++;
  }
  return n;
}

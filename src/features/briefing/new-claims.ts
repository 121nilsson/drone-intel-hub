import { isActivitySpec } from "@/entities/drone/activity";
import { claimCounts, claimGrade } from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import { isFinancialSpec } from "@/entities/procurement/routing";
import type { NewClaim } from "@/features/briefing/briefing-data";
import { outletOf } from "@/features/briefing/outlets";

/**
 * The week's new figures as the summary's prompt lists them: one line per system, attribute and
 * figure, with the unit and by whom it was reported. Pure.
 *
 * Left out: counts of events (what was launched or delivered is not a property of the system),
 * contract and money attributes (the pipeline files those as procurement, not as specifications),
 * and claims the checks rejected (consensus does not count them either). An unconfirmed figure
 * stays, marked, as everywhere else in the app.
 */

export interface ClaimLine {
  drone: Drone;
  spec: SpecAttribute;
  /** The figure with its unit, as the dossier's consensus prints one claim. */
  figure: string;
  /** Every report gave it in another unit, so its decimals are the conversion's. */
  converted: boolean;
  /** No confirmed claim stands behind this figure. */
  unconfirmed: boolean;
  disputed: boolean;
  /** Distinct outlets behind it, newest first. */
  outlets: string[];
  /** The newest claim's date (ISO). */
  latest: string;
}

/**
 * One claim read the way the spec table reads a figure: its own consensus, unit included. A claim
 * with no unit evidenced in its text prints as "unit unknown" there; here the value stays visible
 * and says its unit is not evidenced, never the attribute's unit as if the report had stated it.
 */
export function claimFigure(spec: SpecAttribute, n: NewClaim["claim"]): string {
  const display = consensus({ ...spec, claims: [n] }).display;
  if (/\d/.test(display)) return display;
  return `${String(n.value)} (unit not evidenced)`;
}

export function newClaimLines(claims: readonly NewClaim[]): ClaimLine[] {
  const byKey = new Map<string, ClaimLine>();
  const seenOutlets = new Map<string, Set<string>>();
  for (const n of claims) {
    if (isActivitySpec(n.spec) || isFinancialSpec(n.spec) || !claimCounts(n.claim)) continue;
    const figure = claimFigure(n.spec, n.claim);
    // The canonical number folds "450", "approximately 450" and "450 kg" into one figure.
    const point = n.claim.normalized?.canonicalValue;
    const key = [
      n.drone.id,
      attributeSemantic(n.spec),
      n.spec.scope ?? "",
      point !== undefined ? String(point) : figure,
    ].join("|");
    const converted = !!n.claim.sourceUnit && !figure.endsWith(` ${n.claim.sourceUnit}`);
    const unconfirmed = claimGrade(n.claim) === "unconfirmed";
    const outlet = outletOf(n.claim.source);
    const line = byKey.get(key);
    if (!line) {
      byKey.set(key, {
        drone: n.drone,
        spec: n.spec,
        figure,
        converted,
        unconfirmed,
        disputed: n.disputed,
        outlets: [outlet],
        latest: n.claim.date,
      });
      seenOutlets.set(key, new Set([outlet]));
      continue;
    }
    // One confirmed claim is enough to stand the figure up.
    line.unconfirmed = line.unconfirmed && unconfirmed;
    line.converted = line.converted && converted;
    const outlets = seenOutlets.get(key)!;
    if (!outlets.has(outlet)) {
      outlets.add(outlet);
      line.outlets.push(outlet);
    }
    if (n.claim.date > line.latest) line.latest = n.claim.date;
  }
  return [...byKey.values()].sort((a, b) => b.latest.localeCompare(a.latest));
}

/**
 * "9207.93 kg" as "9,208 kg": the decimals of a converted figure in the thousands are the
 * conversion's, not the report's; one the report stated in this unit keeps them. Only a plain
 * number with a unit; anything else is returned as is.
 */
export function readableFigure(figure: string, converted: boolean): string {
  const m = /^(\d{4,}(?:\.\d+)?)(\s+\D.*)$/.exec(figure);
  if (!m) return figure;
  const digits = converted ? 0 : 6;
  return `${Number(m[1]).toLocaleString("en-US", { maximumFractionDigits: digits })}${m[2]}`;
}

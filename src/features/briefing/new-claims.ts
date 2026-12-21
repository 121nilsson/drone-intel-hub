import { isActivitySpec } from "@/entities/drone/activity";
import { claimCounts, claimGrade } from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import { attributeSemantic, sameAttribute } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import { isFinancialSpec } from "@/entities/procurement/routing";
import type { NewClaim } from "@/features/briefing/briefing-data";

/**
 * The week's new figures as a reader wants them: one line per system, attribute and figure, with
 * the unit, how many times it was reported and by whom. Pure.
 *
 * Left out, and counted so the page can say so: counts of events (what was launched or delivered
 * is not a property of the system), contract and money attributes (the pipeline files those as
 * procurement, not as specifications), and claims the checks rejected (consensus does not count
 * them either). An unconfirmed figure stays, marked, as everywhere else in the app.
 */

export interface ClaimLine {
  /** Stable for React: system, attribute and figure. */
  key: string;
  drone: Drone;
  spec: SpecAttribute;
  /** The figure with its unit, as the dossier's consensus prints one claim. */
  figure: string;
  /** Every report gave it in another unit, so its decimals are the conversion's. */
  converted: boolean;
  /** No confirmed claim stands behind this figure. */
  unconfirmed: boolean;
  disputed: boolean;
  /** How many claims in the window state this figure for this system. */
  count: number;
  /** Distinct outlets behind it, newest first. */
  outlets: string[];
  /** The newest claim's date (ISO). */
  latest: string;
}

export interface NewClaimsView {
  lines: ClaimLine[];
  /** Claims folded into `lines`. */
  shown: number;
  leftOut: { activity: number; money: number; rejected: number };
}

const outletOf = (source: string) => source.split(" · ")[0] ?? source;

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

export function newClaimsView(claims: readonly NewClaim[]): NewClaimsView {
  const leftOut = { activity: 0, money: 0, rejected: 0 };
  const byKey = new Map<string, ClaimLine>();
  const seenOutlets = new Map<string, Set<string>>();
  for (const n of claims) {
    if (isActivitySpec(n.spec)) {
      leftOut.activity++;
      continue;
    }
    if (isFinancialSpec(n.spec)) {
      leftOut.money++;
      continue;
    }
    if (!claimCounts(n.claim)) {
      leftOut.rejected++;
      continue;
    }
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
        key,
        drone: n.drone,
        spec: n.spec,
        figure,
        converted,
        unconfirmed,
        disputed: n.disputed,
        count: 1,
        outlets: [outlet],
        latest: n.claim.date,
      });
      seenOutlets.set(key, new Set([outlet]));
      continue;
    }
    line.count++;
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
  const lines = [...byKey.values()].sort((a, b) => b.latest.localeCompare(a.latest));
  return { lines, shown: lines.reduce((s, l) => s + l.count, 0), leftOut };
}

/** One attribute of one system: a single figure, or every figure the week's reports gave it. */
export interface AttributeRow {
  key: string;
  spec: SpecAttribute;
  /** Newest first. */
  lines: ClaimLine[];
  /** Whether all, some or none of its figures lack a confirmed claim; each line says which. */
  unconfirmed: boolean | "some";
  disputed: boolean;
  /** Claims behind all its figures. */
  count: number;
}

export interface SystemClaims {
  drone: Drone;
  rows: AttributeRow[];
  outlets: string[];
  latest: string;
}

/** The lines by system, newest first, with the figures of one attribute in one row. */
export function claimsBySystem(lines: readonly ClaimLine[]): SystemClaims[] {
  const systems = new Map<string, SystemClaims>();
  for (const l of lines) {
    let s = systems.get(l.drone.id);
    if (!s) {
      s = { drone: l.drone, rows: [], outlets: [], latest: l.latest };
      systems.set(l.drone.id, s);
    }
    for (const o of l.outlets) if (!s.outlets.includes(o)) s.outlets.push(o);
    if (l.latest > s.latest) s.latest = l.latest;
    const row = s.rows.find((r) => sameAttribute(r.spec, l.spec));
    if (!row) {
      s.rows.push({
        key: l.key,
        spec: l.spec,
        lines: [l],
        unconfirmed: l.unconfirmed,
        disputed: l.disputed,
        count: l.count,
      });
      continue;
    }
    row.lines.push(l);
    if (row.unconfirmed !== l.unconfirmed) row.unconfirmed = "some";
    row.disputed ||= l.disputed;
    row.count += l.count;
  }
  return [...systems.values()];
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

/** Two figures longer than this together squeeze the attribute's name off the row. */
const PAIR_WIDTH = 24;

/**
 * The figures of a row in one cell, a confirmed one first. They are never merged into a span: "900-1,500 km" would read as
 * a range somebody reported.
 */
export function rowFigure(row: AttributeRow): string {
  const byStanding = [
    ...row.lines.filter((l) => !l.unconfirmed),
    ...row.lines.filter((l) => l.unconfirmed),
  ];
  const figures = [...new Set(byStanding.map((l) => readableFigure(l.figure, l.converted)))];
  const all = figures.join(" · ");
  if (figures.length <= 1 || (figures.length === 2 && all.length <= PAIR_WIDTH)) return all;
  return `${figures[0]} +${figures.length - 1}`;
}

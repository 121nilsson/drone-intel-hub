import { isFinancialSpec } from "@/entities/procurement/routing";
import { isActivitySpec } from "./activity";
import { claimCounts, claimGrade } from "./claim-review";
import { consensus, type Consensus } from "./consensus";
import { heldBackText, isHardwareFigure } from "./headline-figure";
import { attributeSemantic } from "./spec-engine";
import { specGroupOf, SPEC_GROUPS } from "./spec-groups";
import type { Drone, SpecAttribute } from "./types";

/**
 * Two systems measure by measure. A difference is computed only where both figures are one number
 * in one unit and neither is disputed; anywhere else the row says why there is none, because a
 * percentage reads as a fact whatever it was computed from. Pure.
 */

type Side = "a" | "b";

export interface SideFigure {
  display: string;
  /** A check, an analyst or a voting reader vouches for it (claimGrade). */
  confirmed: boolean;
  /** Nothing could settle it; a figure no check has looked at yet is neither. */
  unconfirmed: boolean;
  disputed: boolean;
}

export type NoDifference = "disputed" | "no_unit" | "unit" | "range" | "scope" | "not_a_number";

export interface MeasureRow {
  semantic: string;
  label: string;
  a: SideFigure;
  b: SideFigure;
  /** How much more the higher side has, as a share of the lower; no side leads when they agree. */
  difference?: { leads?: Side; more: number };
  /** Each side's figure as a share of the higher one, for a bar. */
  share?: { a: number; b: number };
  /** Why there is no difference. */
  why?: NoDifference;
}

export interface OneSided {
  semantic: string;
  label: string;
  side: Side;
  figure: SideFigure;
}

export interface Comparison {
  shared: MeasureRow[];
  oneSided: OneSided[];
}

interface Held {
  spec: SpecAttribute;
  semantic: string;
  c: Consensus;
  sure: boolean;
}

const GROUP_ORDER = [...SPEC_GROUPS.map((g) => g.id as string), "other"];

/** The figure to speak for each measure: confirmed before unconfirmed, then the most sources. */
function read(specs: Drone["specs"]): ReadonlyMap<string, Held> {
  const out = new Map<string, Held>();
  for (const spec of specs) {
    if (isActivitySpec(spec) || isFinancialSpec(spec)) continue;
    const counted = spec.claims.filter((c) => claimCounts(c));
    if (!counted.length) continue;
    const held: Held = {
      spec,
      semantic: attributeSemantic(spec),
      c: consensus(spec),
      sure: counted.some((c) => claimGrade(c) === "confirmed"),
    };
    const was = out.get(held.semantic);
    const better =
      !was ||
      // The plain measure before one narrowed to a condition ("at low altitude").
      Number(!held.spec.scope) - Number(!was.spec.scope) ||
      Number(held.sure) - Number(was.sure) ||
      held.c.sources - was.c.sources;
    if (better === true || Number(better) > 0) out.set(held.semantic, held);
  }
  return out;
}

// Suggesting pairs compares one system with many; an edit replaces `specs`, so its identity is what
// the reading belongs to.
const known = new WeakMap<Drone["specs"], ReadonlyMap<string, Held>>();

function measures(d: Pick<Drone, "specs">): ReadonlyMap<string, Held> {
  let m = known.get(d.specs);
  if (!m) known.set(d.specs, (m = read(d.specs)));
  return m;
}

/** Consensus holds a number back when no report states its unit. */
const lacksUnit = ({ c }: Held) => c.display === "unit unknown";

const figure = (h: Held): SideFigure => {
  const { c, sure } = h;
  return {
    display: (lacksUnit(h) && heldBackText(h.spec)) || c.display,
    confirmed: sure,
    unconfirmed: !!c.unconfirmed,
    disputed: c.disputed,
  };
};

/** Under this the two figures say the same thing. */
const SAME = 0.05;

const isSpan = (c: Consensus) =>
  (c.explicitRanges ?? []).some((r) => r.min !== undefined && r.max !== undefined && r.min < r.max);

function reason(a: Held, b: Held): NoDifference | undefined {
  if ((a.spec.scope ?? "") !== (b.spec.scope ?? "")) return "scope";
  if (a.c.disputed || b.c.disputed) return "disputed";
  if (lacksUnit(a) || lacksUnit(b)) return "no_unit";
  if (!a.c.median || !b.c.median || a.c.median < 0 || b.c.median < 0) return "not_a_number";
  if (!isHardwareFigure(a.spec, a.semantic)) return "not_a_number";
  if (!a.c.unit || a.c.unit !== b.c.unit) return "unit";
  if (isSpan(a.c) || isSpan(b.c)) return "range";
  return undefined;
}

function row(a: Held, b: Held): MeasureRow {
  const base = { semantic: a.semantic, label: a.spec.label, a: figure(a), b: figure(b) };
  const why = reason(a, b);
  if (why) return { ...base, why };
  const [x, y] = [a.c.median!, b.c.median!];
  const more = Math.max(x, y) / Math.min(x, y) - 1;
  return {
    ...base,
    difference: more < SAME ? { more } : { leads: x > y ? "a" : "b", more },
    share: { a: x / Math.max(x, y), b: y / Math.max(x, y) },
  };
}

/** What both systems have a figure for, comparable measures first, and what only one of them has. */
export function compareSystems(a: Pick<Drone, "specs">, b: Pick<Drone, "specs">): Comparison {
  const [left, right] = [measures(a), measures(b)];
  const order = (semantic: string) => GROUP_ORDER.indexOf(specGroupOf(semantic));
  const shared = [...left.values()]
    .flatMap((h) => (right.has(h.semantic) ? [row(h, right.get(h.semantic)!)] : []))
    .sort(
      (p, q) =>
        Number(!p.difference) - Number(!q.difference) || order(p.semantic) - order(q.semantic),
    );
  const only = (
    from: ReadonlyMap<string, Held>,
    other: ReadonlyMap<string, Held>,
    side: Side,
  ): OneSided[] =>
    [...from.values()]
      .filter((h) => !other.has(h.semantic))
      .map((h) => ({ semantic: h.semantic, label: h.spec.label, side, figure: figure(h) }))
      .sort((p, q) => order(p.semantic) - order(q.semantic));
  return { shared, oneSided: [...only(left, right, "a"), ...only(right, left, "b")] };
}

/** What having more of a measure means in words. A measure without a wording is left to the table. */
const MORE_OF: readonly [RegExp, string][] = [
  [/^range\.detection/, "sees farther"],
  [/^range\.engagement/, "engages farther out"],
  [/^range\.(?!min)/, "reaches farther"],
  [/^speed\.target/, "engages faster targets"],
  [/^speed\.cruise/, "cruises faster"],
  [/^speed\./, "is faster"],
  [/^endurance\./, "stays up longer"],
  [/^payload\.warhead/, "has a heavier warhead"],
  [/^payload\.capacity/, "carries more"],
  [/^altitude\.target_max/, "engages higher targets"],
  [/^altitude\.(?:max|service_ceiling)/, "flies higher"],
  [/^weight\./, "is heavier"],
  [/^dimension\.wingspan/, "has a wider wingspan"],
  [/^dimension\.length/, "is longer"],
];

const listed = (words: string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

const isSure = (r: MeasureRow) => r.a.confirmed && r.b.confirmed;

/** What the comparison comes to, and what that rests on: one sentence each. */
export function comparisonSummary(
  c: Comparison,
  names: { a: string; b: string },
): { conclusion: string; basis: string } {
  const compared = c.shared.filter((r) => r.difference);
  if (!compared.length)
    return {
      conclusion: c.shared.length
        ? `No measure can be compared between ${names.a} and ${names.b}.`
        : `${names.a} and ${names.b} have no measure in common.`,
      basis: c.shared.length
        ? `${c.shared.length} shared, but none is one undisputed number in one unit on both sides.`
        : "",
    };
  const said = (side: Side) => [
    ...new Set(
      compared
        .filter((r) => r.difference!.leads === side)
        .flatMap((r) => MORE_OF.find(([of]) => of.test(r.semantic))?.[1] ?? []),
    ),
  ];
  // Two speeds that point opposite ways say neither is faster.
  const told = { a: said("a"), b: said("b") };
  const parts = (["a", "b"] as const).flatMap((side) => {
    const own = told[side].filter((w) => !told[side === "a" ? "b" : "a"].includes(w)).slice(0, 3);
    return own.length ? [`${names[side]} ${listed(own)}`] : [];
  });
  const sure = compared.filter(isSure).length;
  const n = compared.length;
  return {
    conclusion: parts.length
      ? `${parts.join("; ")}.`
      : compared.some((r) => r.difference!.leads)
        ? "They differ, see below."
        : "They are about the same on what can be compared.",
    basis: `Based on ${n} shared ${n === 1 ? "measure" : "measures"}, ${
      sure === n
        ? n === 1
          ? "confirmed"
          : "all confirmed"
        : sure
          ? `${sure} of them confirmed`
          : `${n === 1 ? "not" : "none of them"} confirmed`
    } on both sides.`,
  };
}

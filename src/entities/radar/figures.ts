import { figureHistory, publishedDay, type FigureMoment } from "@/entities/drone/picture-changes";
import { outletName } from "@/entities/briefing/outlets";
import {
  SAME_FIGURE,
  centralOfAll,
  disputedAt,
  readFigure,
  type Consensus,
  type Interval,
} from "@/entities/drone/consensus";
import { readsVerified } from "@/entities/drone/entailment";
import { HEADLINE_MEASURES, inCatalogueScope } from "@/entities/drone/headline-count";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { toleranceFor, type AttributeTolerance } from "@/entities/normalization/core-registry";
import { DAY_MS, weekOf, weeksEnd } from "./weeks";

/**
 * Headline figures that changed or that sources came to disagree on, over the whole catalogue. In the
 * week of 22 December 2026 36 moved in some way, which nobody reads. The rule: the figure was confirmed
 * before and after, and it moved by a third or more, or the sources began to disagree, or a step was
 * recognised, and that still holds: a figure that has gone back is no change. What that leaves out is
 * counted. It may be an upgrade, a variant's figure or a misreading of ours: nothing here can tell which.
 *
 * The history is read without the second reader's holds, so a figure does not leave the list when one of
 * its sides is held: that is the answer to the question the list asks. Pure.
 */

/** Weeks the list goes back, the newest included: a week often has none. */
export const FIGURE_WEEKS = 4;
export const MAX_FIGURES = 15;
/**
 * How far a figure must have moved, of the higher value. The bar between two sources (60 %) leaves out
 * a payload that doubled. The moves of eleven weeks up to 28 December 2026 were 25 % or less, or 40 %
 * and more.
 */
export const MIN_MOVE = 1 / 3;
/** Decided figures below which no share is given. */
export const MIN_DECIDED = 20;
/** Days the second reader has to hold a figure that was shown. */
export const DECIDE_DAYS = 14;

/**
 * step: at least two later sources agree on another value than the ones before. one_later: one later
 * outlet says something else. disputed: sources disagree in another way, or a date is missing.
 * replaced: the figure is another, and still is, and the sources do not disagree, as when an outlet
 * restates its own.
 */
export type FigureState = "step" | "one_later" | "disputed" | "replaced";

export interface FigureRow {
  /** `figureKey`: one row per figure, its newest change. */
  key: string;
  id: string;
  name: string;
  /** As the attribute is stored, in the language of its report. */
  label: string;
  semantic: string;
  before: string;
  /** The figure since then; where the sources disagree, what the later report says. */
  after: string;
  /** The day the later report was published; the day we read it when it has no date. */
  day: string;
  dated: boolean;
  /** Every report behind either value has a date, so the later one is known to be later. */
  ordered: boolean;
  /** 0 for the newest week. */
  week: number;
  state: FigureState;
  /** Who made the later report, three at most. */
  by: string[];
  /** The second reader holds a claim behind it as unconfirmed. */
  held: boolean;
  /** The claims behind both sides, and how many of them the second reader has yet to read. */
  claims: string[];
  unread: number;
}

/** What the rule leaves out, in the weeks the list goes back. */
export interface FiguresLeftOut {
  /** It moved by less than a third, or only the wording changed. */
  small: number;
  /** One of the two has no number, or they are in different units. */
  uncompared: number;
  /** It changed and has gone back or on since, or the dispute has ended. */
  past: number;
  /** Not confirmed before and after. */
  unconfirmed: number;
  /** On an entry that is not what the catalogue is about. */
  outside: number;
}

/** What became of the figures shown on earlier nights. */
export interface FiguresProof {
  /** Nights the list has been shown on before this one. */
  nights: number;
  shown: number;
  /** Held within 14 days since they were first shown. */
  held: number;
  /** Shown 14 days ago or more, every claim read, and none held in that time. */
  stood: number;
  /** Shown 14 days ago or more, not held, with a claim not read or gone. */
  unread: number;
  /** Shown less than 14 days ago and not held. */
  waiting: number;
}

export interface Figures {
  rows: FigureRow[];
  over: number;
  leftOut: FiguresLeftOut;
  proof: FiguresProof;
}

/** A figure an earlier night listed. */
export interface ShownFigure {
  night: string;
  rows: readonly Pick<FigureRow, "key" | "day" | "claims" | "held">[];
}

const isHeld = (c: SpecClaim) => !!c.readerHold && !c.readerHold.releasedAt;

const withoutHolds = (spec: SpecAttribute): SpecAttribute =>
  spec.claims.some((c) => c.readerHold)
    ? {
        ...spec,
        claims: spec.claims.map((c) => {
          const { readerHold: _, ...rest } = c;
          return rest;
        }),
      }
    : spec;

/**
 * One attribute of one entry, under the same key every night. An entry can have two attributes with one
 * stored key (Geran-2's payload and warhead), and two of one measure.
 */
export function figureKey(d: Pick<Drone, "id" | "specs">, spec: SpecAttribute): string {
  const semantic = attributeSemantic(spec);
  const n = d.specs
    .filter((s) => s.key === spec.key && attributeSemantic(s) === semantic)
    .indexOf(spec);
  return [d.id, spec.key, semantic, ...(n > 0 ? [n + 1] : [])].join("|");
}

function intervalOf(f: Consensus): Interval | undefined {
  if (f.median !== undefined) return { lo: f.median, hi: f.median };
  if (f.min === undefined && f.max === undefined) return undefined;
  return { lo: f.min ?? -Infinity, hi: f.max ?? Infinity };
}

/** Both have a number, and in the same unit. */
export const comparable = (a: Consensus, b: Consensus): boolean =>
  !!intervalOf(a) && !!intervalOf(b) && (a.unit ?? "") === (b.unit ?? "");

/**
 * As far apart as two sources must be for the consensus to call them a disagreement, or as `tolerance`
 * says. Measured as the consensus does between two sources, from the higher of the two, so the order
 * they came in makes no difference. False for two that are not `comparable`.
 */
export function apart(
  spec: SpecAttribute,
  one: Consensus,
  other: Consensus,
  tolerance: AttributeTolerance = toleranceFor(attributeSemantic(spec)),
): boolean {
  const [a, b] = [intervalOf(one), intervalOf(other)];
  if (!a || !b || !comparable(one, other)) return false;
  const central = centralOfAll([a, b]);
  return central !== undefined && disputedAt([a, b], central, tolerance);
}

/** Within this two sources round one figure. */
export const ROUNDING: AttributeTolerance = { rel: SAME_FIGURE, abs: 0 };
const MOVED: AttributeTolerance = { rel: MIN_MOVE, abs: 0 };

/** Undefined when nothing changed; "listed", or why the rule leaves it out. */
function judge(
  spec: SpecAttribute,
  before: FigureMoment,
  after: FigureMoment,
): "listed" | "small" | "uncompared" | "unconfirmed" | undefined {
  const began = after.figure.disputed && !before.figure.disputed;
  const step = !!after.figure.stepChange && !before.figure.stepChange;
  if (before.figure.display === after.figure.display && !began && !step) return undefined;
  if (before.standing !== "confirmed" || after.standing !== "confirmed") return "unconfirmed";
  if (began || step) return "listed";
  if (!comparable(before.figure, after.figure)) return "uncompared";
  return apart(spec, before.figure, after.figure, MOVED) ? "listed" : "small";
}

/** Whether what a change says of the figure is still so. */
function stands(spec: SpecAttribute, history: readonly FigureMoment[], n: number): boolean {
  const { figure } = history[n]!;
  const now = history.at(-1)!.figure;
  if (figure.disputed) return now.disputed;
  const same = (other: Consensus) =>
    comparable(figure, other) && !apart(spec, figure, other, ROUNDING);
  if (now.disputed || !same(now)) return false;
  // Read as 600 km/h for a week, and 1,000 before and since: nothing has changed.
  return !!figure.stepChange || !history.slice(0, n - 1).some((m) => same(m.figure));
}

function stateOf(before: FigureMoment, after: FigureMoment, dated: boolean): FigureState {
  if (after.figure.stepChange) return "step";
  if (!after.figure.disputed) return "replaced";
  const outlets = new Set(after.claims.map((c) => outletName(c.source)));
  return dated && !before.figure.disputed && outlets.size === 1 ? "one_later" : "disputed";
}

/** Systems whose history is read in one step. */
const STEP_SYSTEMS = 200;

export interface FiguresInput {
  now: number;
  view: readonly Drone[];
  /** When each post was published. */
  publishedAt: ReadonlyMap<string, string>;
  /** The lists of earlier nights. */
  shown: readonly ShownFigure[];
}

/** `perWeek`: the figures whose newest change lies in the week. */
export function* figures(
  input: FiguresInput,
): Generator<void, { list: Figures; perWeek: (week: number) => number }> {
  const { now, view, publishedAt } = input;
  const end = weeksEnd(now);
  const leftOut: FiguresLeftOut = {
    small: 0,
    uncompared: 0,
    past: 0,
    unconfirmed: 0,
    outside: 0,
  };
  const perWeek = new Map<number, number>();
  const rows: FigureRow[] = [];
  for (const [i, d] of view.entries()) {
    if (i % STEP_SYSTEMS === STEP_SYSTEMS - 1) yield;
    for (const stored of d.specs) {
      // One claim makes one moment, and nothing to compare it with.
      if (stored.claims.length < 2 || !HEADLINE_MEASURES.has(attributeSemantic(stored))) continue;
      const spec = withoutHolds(stored);
      const history = figureHistory(spec, { publishedAt });
      let newest: { before: FigureMoment; after: FigureMoment; week: number } | undefined;
      for (const [n, after] of history.entries()) {
        const before = history[n - 1];
        const week = weekOf(Date.parse(after.day) + DAY_MS / 2, end);
        const verdict = before && week >= 0 && judge(spec, before, after);
        if (!before || !verdict) continue;
        const why = !inCatalogueScope(d)
          ? "outside"
          : verdict === "listed" && !stands(spec, history, n)
            ? "past"
            : verdict;
        if (why === "listed") newest = { before, after, week };
        else if (week < FIGURE_WEEKS) leftOut[why]++;
      }
      if (!newest) continue;
      const { before, after, week } = newest;
      perWeek.set(week, (perWeek.get(week) ?? 0) + 1);
      if (week < FIGURE_WEEKS) rows.push(rowOf(d, stored, before, after, week, publishedAt));
    }
  }
  rows.sort((a, b) => b.day.localeCompare(a.day) || a.key.localeCompare(b.key));
  return {
    list: {
      rows: rows.slice(0, MAX_FIGURES),
      over: rows.length,
      leftOut,
      proof: proofOf(input),
    },
    perWeek: (week) => perWeek.get(week) ?? 0,
  };
}

/** What the newest report of that day gives, as the consensus words it. */
const laterValue = ({ known, claims }: FigureMoment): string | undefined =>
  readFigure(known).sources.find((s) => s.speaking.some((c) => c.id === claims.at(-1)?.id))?.value;

function rowOf(
  d: Drone,
  stored: SpecAttribute,
  before: FigureMoment,
  after: FigureMoment,
  week: number,
  publishedAt: ReadonlyMap<string, string>,
): FigureRow {
  const step = after.figure.stepChange;
  const hasDate = (c: SpecClaim) => publishedDay(c, { publishedAt }) !== "";
  const dated = after.claims.every(hasDate);
  const ids = new Set(after.known.claims.flatMap((c) => c.id ?? []));
  const behind = stored.claims.filter((c) => c.id && ids.has(c.id));
  return {
    key: figureKey(d, stored),
    id: d.id,
    name: d.name,
    label: stored.label,
    semantic: attributeSemantic(stored),
    before: step?.previous.display ?? before.figure.display,
    after:
      step?.current.display ??
      (after.figure.disputed ? laterValue(after) : undefined) ??
      after.figure.display,
    day: after.day,
    dated,
    ordered: after.known.claims.every(hasDate),
    week,
    state: stateOf(before, after, dated),
    by: [...new Set(after.claims.map((c) => outletName(c.source)))].slice(0, 3),
    held: behind.some(isHeld),
    claims: [...ids],
    unread: behind.filter((c) => readsVerified(c) && !c.entailment).length,
  };
}

/** A figure is counted from the first night that listed it, and one that was held by then is not. */
function proofOf({ now, view, shown }: FiguresInput): FiguresProof {
  const first = new Map<string, { at: number; claims: readonly string[] }>();
  const heldBefore = new Set<string>();
  for (const { night, rows } of [...shown].sort((a, b) => a.night.localeCompare(b.night)))
    for (const r of rows) {
      const key = `${r.key}|${r.day}`;
      if (first.has(key) || heldBefore.has(key)) continue;
      if (r.held) heldBefore.add(key);
      else first.set(key, { at: Date.parse(night), claims: r.claims });
    }
  const byId = new Map(
    view.flatMap((d) => d.specs.flatMap((s) => s.claims.flatMap((c) => (c.id ? [[c.id, c]] : [])))),
  ) as ReadonlyMap<string, SpecClaim>;
  const proof: FiguresProof = {
    nights: new Set(shown.map((s) => s.night)).size,
    shown: first.size,
    held: 0,
    stood: 0,
    unread: 0,
    waiting: 0,
  };
  for (const { at, claims } of first.values()) {
    const due = at + DECIDE_DAYS * DAY_MS;
    const of = claims.map((id) => byId.get(id));
    if (of.some((c) => c && isHeld(c) && Date.parse(c.readerHold!.at) < due)) proof.held++;
    else if (now < due) proof.waiting++;
    else if (of.every((c) => c?.entailment)) proof.stood++;
    else proof.unread++;
  }
  return proof;
}

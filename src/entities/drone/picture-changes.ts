import { readTime } from "@/entities/dispatch/post-time";
import { countryName } from "@/entities/normalization/country";
import { isAhead, eventRows } from "./event-rows";
import { claimCounts } from "./claim-review";
import { consensus, type Consensus, type ConsensusOptions } from "./consensus";
import { figureStanding, type FigureStanding } from "./capabilities";
import { isHardwareFigure } from "./headline-figure";
import { eventTime } from "./reported-events";
import { attributeSemantic } from "./spec-engine";
import { withoutReport } from "./starting-data";
import type { Drone, ReportedEventKind, SpecAttribute, SpecClaim } from "./types";

/**
 * What changed the picture of a system, newest first: a first figure, a figure that moved, one that
 * became confirmed or disputed, a user a report added, and the events of a month. The intake's own
 * notes ("Merged intake: ...") are the Ledger's and never appear.
 *
 * A figure's history is worked out, not stored: the counted claims are added in the order their
 * reports came and the consensus is read after each day. The verdicts are today's, so a line says
 * what the reports there were at the time add up to now. A rejected claim never makes a line. Pure.
 */
export type PictureChange = { date: string; key: string } & (
  | {
      kind: "figure";
      label: string;
      display: string;
      /** The figure before; absent for the first one. */
      previous?: string;
      standing: FigureStanding;
      disputed: boolean;
      sources: readonly string[];
    }
  | {
      kind: "standing";
      label: string;
      display: string;
      change: "confirmed" | "unconfirmed" | "disputed" | "settled";
      standing: FigureStanding;
      disputed: boolean;
      sources: readonly string[];
    }
  | { kind: "operator"; name: string; sources: readonly string[] }
  | { kind: "events"; month: string; events: { kind: ReportedEventKind; count: number }[] }
  | { kind: "note"; text: string; sources: readonly string[] }
);

export type PictureChangeKind = PictureChange["kind"];

export const isoDay = (at: string | undefined): string => {
  const t = readTime(at);
  return t === undefined ? "" : new Date(t).toISOString().slice(0, 10);
};

const byDay = (claims: readonly { claim: SpecClaim; day: string }[]) => {
  const days = new Map<string, SpecClaim[]>();
  for (const { claim, day } of claims) days.set(day, [...(days.get(day) ?? []), claim]);
  return [...days].sort((a, b) => a[0].localeCompare(b[0]));
};

/** A figure as it stood after the reports of one day. */
export interface FigureMoment {
  day: string;
  /** The claims of that day's reports. */
  claims: readonly SpecClaim[];
  /** The attribute with the claims there were by then. */
  known: SpecAttribute;
  figure: Consensus;
  standing: FigureStanding;
}

/** The day a claim's report was published, from its post or the claim itself; "" when neither says. */
export const publishedDay = (claim: SpecClaim, options: ConsensusOptions): string =>
  isoDay(options.publishedAt?.get(claim.sourceId ?? "")) || isoDay(claim.publishedAt);

/**
 * A figure's history, one moment per day with a counted report, oldest first. A report without a date
 * of its own stands on the day it was read.
 */
export function figureHistory(spec: SpecAttribute, options: ConsensusOptions): FigureMoment[] {
  if (!isHardwareFigure(spec, attributeSemantic(spec))) return [];
  const dated = spec.claims.flatMap((claim) => {
    if (!claimCounts(claim) || withoutReport(claim)) return [];
    const day = publishedDay(claim, options) || isoDay(claim.date);
    return day ? [{ claim, day }] : [];
  });
  const soFar: SpecClaim[] = [];
  return byDay(dated).flatMap(([day, claims]) => {
    soFar.push(...claims);
    // The stored order decides ties between wordings in the consensus, so it is kept.
    const known = { ...spec, claims: spec.claims.filter((c) => soFar.includes(c)) };
    const figure = consensus(known, options);
    if (figure.display === "—" || figure.display === "unit unknown") return [];
    return [{ day, claims, known, figure, standing: figureStanding(known, figure) }];
  });
}

function figureChanges(d: Pick<Drone, "specs">, options: ConsensusOptions): PictureChange[] {
  const out: PictureChange[] = [];
  d.specs.forEach((spec, at) => {
    let before: { display: string; standing: FigureStanding; disputed: boolean } | undefined;
    for (const { day, claims, figure, standing } of figureHistory(spec, options)) {
      const now = { display: figure.display, standing, disputed: figure.disputed };
      const line = {
        key: `${at}|${spec.key}|${day}`,
        date: day,
        label: spec.label,
        ...now,
        sources: [...new Set(claims.map((x) => x.source))],
      };
      if (!before || before.display !== now.display)
        out.push({
          kind: "figure",
          ...line,
          ...(before ? { previous: before.display } : {}),
        });
      else if (before.standing !== now.standing && now.standing !== "unchecked")
        out.push({ kind: "standing", ...line, change: now.standing });
      else if (before.disputed !== now.disputed)
        out.push({ kind: "standing", ...line, change: now.disputed ? "disputed" : "settled" });
      before = now;
    }
  });
  return out;
}

const OPERATOR = "operator|";

/** Users a merge recorded as new, while the entry still has them. */
function operatorChanges(d: Pick<Drone, "operators" | "evolution">): PictureChange[] {
  const first = new Map<string, PictureChange>();
  for (const e of [...d.evolution].sort((a, b) => a.date.localeCompare(b.date)))
    for (const fact of e.intake?.added ?? []) {
      const code = fact.startsWith(OPERATOR) ? fact.slice(OPERATOR.length) : "";
      if (!code || first.has(code) || !d.operators.includes(code)) continue;
      first.set(code, {
        kind: "operator",
        key: fact,
        date: isoDay(e.date),
        name: countryName(code),
        sources: [e.source],
      });
    }
  return [...first.values()];
}

function eventChanges(d: Pick<Drone, "reportedEvents">, today: string): PictureChange[] {
  const months = new Map<string, Map<ReportedEventKind, number>>();
  for (const { event } of eventRows(d.reportedEvents ?? [])) {
    const month = eventTime(event).slice(0, 7);
    if (!month || isAhead(event, today)) continue;
    const kinds = months.get(month) ?? new Map<ReportedEventKind, number>();
    kinds.set(event.kind, (kinds.get(event.kind) ?? 0) + 1);
    months.set(month, kinds);
  }
  return [...months].map(([month, kinds]) => ({
    kind: "events" as const,
    key: `events|${month}`,
    date: month,
    month,
    events: [...kinds].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count),
  }));
}

const URL = /\s*[(·—-]?\s*https?:\/\/[^\s)]+\)?/gi;

/** Notes about the hardware itself (a new motor, a new warhead). `other` is the intake's kind. */
const noteChanges = (d: Pick<Drone, "evolution">): PictureChange[] =>
  d.evolution.flatMap((e, i) =>
    e.kind === "other" || e.kind === "mention"
      ? []
      : [
          {
            kind: "note" as const,
            key: `note|${i}`,
            date: isoDay(e.date),
            text: e.description.replace(URL, "").trim(),
            sources: [e.source],
          },
        ],
  );

export function pictureChanges(
  d: Pick<Drone, "specs" | "operators" | "evolution" | "reportedEvents">,
  options: ConsensusOptions,
  today: string,
): PictureChange[] {
  return [
    ...figureChanges(d, options),
    ...operatorChanges(d),
    ...eventChanges(d, today),
    ...noteChanges(d),
    // A month ("2026-12") sorts under its days, and what has no date comes last.
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Users on the entry that no dated report is recorded for: they were there before intake kept it. */
export const undatedOperators = (d: Pick<Drone, "operators" | "evolution">): string[] => {
  const dated = new Set(d.evolution.flatMap((e) => e.intake?.added ?? []));
  return d.operators.filter((o) => !dated.has(OPERATOR + o)).map(countryName);
};

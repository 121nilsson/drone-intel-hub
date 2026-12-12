import type { AliasStanding, AliasStandingKind } from "./alias-standing";
import { ALIAS_STANDINGS } from "./alias-standing";
import type { AliasClaim } from "./types";

/**
 * The waiting alias candidates of one entry, grouped by why each waits, so the dossier shows one
 * line per reason with a count and opens a group to its rows. Pure; the standings are the ones the
 * identity loop acts on (alias-standing.ts), so the sentence says what the loop will do.
 */

export interface AliasGroup {
  /** "other" holds a candidate no standing describes. */
  standing: AliasStandingKind | "other";
  count: number;
  /** One line: how many, what they are, and when the system sets them aside. */
  sentence: string;
  claims: AliasClaim[];
}

const NOUN: Record<AliasStandingKind | "other", [one: string, many: string]> = {
  descriptive: ["description, not a name", "descriptions, not names"],
  other_system: ["name of another system", "names of other systems"],
  contested: ["tied to another system too", "tied to another system too"],
  awaiting_second_source: ["waiting for a second source", "waiting for a second source"],
  other: ["waiting for a decision", "waiting for a decision"],
};

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function due(standings: readonly (AliasStanding | undefined)[], now: number): string {
  const dues = standings.map((s) => s?.ageOut?.due);
  // One claim that no rule sets aside leaves the group as "an analyst decides".
  if (!dues.length || dues.some((d) => d === undefined))
    return "no rule sets them aside; an analyst decides";
  const times = dues as number[];
  const first = Math.min(...times);
  const last = Math.max(...times);
  if (last <= now) return "set aside on the next run";
  if (first <= now) return `set aside from the next run to ${day(last)}`;
  return first === last || day(first) === day(last)
    ? `set aside on ${day(first)}`
    : `set aside from ${day(first)} to ${day(last)}`;
}

/** Candidates grouped by standing, in the standings' own order, empty groups left out. */
export function groupAliasCandidates(
  candidates: readonly AliasClaim[],
  standings: ReadonlyMap<string, AliasStanding>,
  now: number,
): AliasGroup[] {
  const by = new Map<AliasGroup["standing"], AliasClaim[]>();
  for (const c of candidates) {
    const kind = standings.get(c.id)?.standing ?? "other";
    by.set(kind, [...(by.get(kind) ?? []), c]);
  }
  return [...ALIAS_STANDINGS, "other" as const].flatMap((kind) => {
    const claims = by.get(kind);
    if (!claims?.length) return [];
    const noun = NOUN[kind][claims.length === 1 ? 0 : 1];
    return [
      {
        standing: kind,
        count: claims.length,
        sentence: `${claims.length} ${noun}, ${due(
          claims.map((c) => standings.get(c.id)),
          now,
        )}.`,
        claims,
      },
    ];
  });
}

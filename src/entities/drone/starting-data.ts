import type { Drone, EvolutionEvent, SpecClaim } from "./types";

/**
 * The figures the catalogue was started with (seed.ts). No report was kept for any of them, so they
 * carry this source and no date.
 *
 * They once named an outlet ("ISW", "Militarnyi") and a date counted back from the day the process
 * started. Neither was true: three figures read as three independent sources, and an outlet that
 * is also monitored was counted as having said something nobody can show it said.
 */
export const STARTING_SOURCE = "Starting data";

/**
 * No report stands behind this claim. It is nobody's testimony: never a source, and it speaks for
 * a figure only while no report does (consensus.ts). One an analyst confirmed has the analyst's
 * word behind it and counts like any confirmed claim.
 */
export const withoutReport = (c: Pick<SpecClaim, "source" | "review">): boolean =>
  c.source === STARTING_SOURCE && c.review?.verdict !== "confirmed";

/** Every outlet the starting figures were ever stored under, for the entries written before. */
const INVENTED_OUTLETS: ReadonlySet<string> = new Set([
  "Almaz-Antey brochure",
  "Brave1",
  "CAR",
  "CIT",
  "Defense Express",
  "Forbes",
  "GUR",
  "GUR briefing",
  "ISW",
  "Janes",
  "Kyiv Independent",
  "Media",
  "Militarnyi",
  "NT Service",
  "Navy News",
  "OSINT",
  "OSINT Telegram",
  "RU milblog",
  "RU milblog (dive)",
  "RUSI",
  "Rybar",
  "Saab",
  "TASS",
  "UA EW unit",
  "Ukroboronprom",
  "WB Group",
  "ZALA",
]);

/**
 * A stored starting figure that still names an outlet. Every other claim says how it came in: a
 * post id, a quote, or the engine that read it. One an analyst ruled on or moved is theirs.
 */
const mislabelledClaim = (c: SpecClaim): boolean =>
  INVENTED_OUTLETS.has(c.source) &&
  !c.sourceId &&
  !c.evidence &&
  !c.raw &&
  !c.extractionEngine &&
  !c.model &&
  !c.review &&
  !c.movedFrom &&
  !c.kept;

/** The starting notes by their text: an outlet alone could be one an analyst typed for a paste. */
const STARTING_NOTES: ReadonlySet<string> = new Set([
  "Thermobaric warhead variant observed",
  "Warhead claims upgraded 50 → 90 kg",
  "Rear-facing camera + LTE modem for in-flight retasking",
  "Range claim extended to 1500 km",
  "Video link hopped 868 → 2.4 GHz on captured airframe",
  "Spool length claim extended to 20 km",
  "Swap to domestic 2807 motors",
  "R-73 air-to-air missile launcher fitted",
  "First cataloged",
  "Onboard jammer fitted",
]);

const mislabelledNote = (e: EvolutionEvent): boolean =>
  STARTING_NOTES.has(e.description) && e.source !== STARTING_SOURCE && !e.kept;

/**
 * What was taken off one entry, as the ledger keeps it and an analyst gets it back. A contradiction
 * check that backed the figure goes too: it weighed the invented outlets ("two independent reports
 * corroborate each other"). One that set a figure aside stays, so no figure comes back unasked.
 */
export interface StartingLabels {
  claims: Array<{
    specKey: string;
    claimId: string;
    source: string;
    date: string;
    adjudication?: NonNullable<SpecClaim["adjudication"]>;
  }>;
  notes: Array<{ description: string; source: string; date: string }>;
}

/** The entry with its starting data named as that, and what was taken off. Undefined: nothing to do. */
export function withoutInventedLabels(
  drone: Drone,
): { drone: Drone; taken: StartingLabels } | undefined {
  const taken: StartingLabels = { claims: [], notes: [] };
  const specs = drone.specs.map((s) =>
    // A claim without an id could not be found again to put its label back.
    s.claims.some((c) => c.id && mislabelledClaim(c))
      ? {
          ...s,
          claims: s.claims.map((c) => {
            if (!c.id || !mislabelledClaim(c)) return c;
            const { adjudication, ...rest } = c;
            const backed = adjudication?.verdict === "supported" ? { adjudication } : {};
            taken.claims.push({
              specKey: s.key,
              claimId: c.id,
              source: c.source,
              date: c.date,
              ...backed,
            });
            return {
              ...("adjudication" in backed ? rest : c),
              source: STARTING_SOURCE,
              date: "",
            };
          }),
        }
      : s,
  );
  const evolution = (drone.evolution ?? []).map((e) => {
    if (!mislabelledNote(e)) return e;
    taken.notes.push({ description: e.description, source: e.source, date: e.date });
    return { ...e, source: STARTING_SOURCE, date: "" };
  });
  if (!taken.claims.length && !taken.notes.length) return undefined;
  return { drone: { ...drone, specs, evolution }, taken };
}

/**
 * The labels put back by an analyst, marked `kept` so the repair leaves them. Only starting data
 * takes one; undefined when nothing on the entry matches any more.
 */
export function withInventedLabels(
  drone: Drone,
  labels: StartingLabels,
  at: string,
): Drone | undefined {
  const kept = { by: "analyst" as const, at };
  let found = false;
  const specs = drone.specs.map((s) => ({
    ...s,
    claims: s.claims.map((c) => {
      const was =
        c.source === STARTING_SOURCE ? labels.claims.find((l) => l.claimId === c.id) : undefined;
      if (!was) return c;
      found = true;
      const backed = was.adjudication ? { adjudication: was.adjudication } : {};
      return { ...c, ...backed, source: was.source, date: was.date, kept };
    }),
  }));
  const evolution = drone.evolution.map((e) => {
    const was =
      e.source === STARTING_SOURCE
        ? labels.notes.find((l) => l.description === e.description)
        : undefined;
    if (!was) return e;
    found = true;
    return { ...e, source: was.source, date: was.date, kept };
  });
  return found ? { ...drone, specs, evolution, updatedAt: at } : undefined;
}

import type { Candidate, Drone } from "@/entities/drone/types";
import { isActivitySpec } from "@/entities/drone/activity";
import { factKeys, without, withoutFacts } from "@/entities/drone/intake-record";
import { mergeFacts } from "./pipeline-actions";
import { applyNormalization } from "./pipeline-internal";

const SHARED = /^(?!claim\||origin\|)/;

/**
 * The entry without what these readings put into it (`EvolutionEvent.intake`), or undefined when
 * it holds no record of them. A fact a report filed here since also states stays, as that report's:
 * those reports are merged again and what only the undone reading had kept them from adding is kept.
 * What such a report states but the entry lacks was removed by somebody and stays out, and so does
 * what an earlier report states: the entry had gone without it until this reading.
 */
export function undoMerges(
  entry: Drone,
  ids: ReadonlySet<string>,
  candidates: readonly Candidate[],
): Drone | undefined {
  const mine = entry.evolution.flatMap((e) =>
    e.intake && ids.has(e.intake.candidateId) ? [e.intake] : [],
  );
  if (!mine.length) return undefined;
  const bare = withoutFacts(entry, new Set(mine.flatMap((r) => r.added)));
  const first = entry.evolution.findIndex((e) => e.intake && ids.has(e.intake.candidateId));
  const since = entry.evolution[first]!.date;
  const later = new Set(entry.evolution.slice(first).map((e) => e.intake?.candidateId));
  let evolution = entry.evolution.filter((e) => !e.intake || !ids.has(e.intake.candidateId));
  // Claims are one report's own; the rest of the entry is worked on without them.
  let facts: Drone = { ...bare, specs: [] };
  const had: Drone = { ...entry, specs: [] };
  const hadKeys = factKeys(had);
  if ([...without(hadKeys, factKeys(facts))].some((k) => SHARED.test(k))) {
    const others = candidates
      .filter(
        (c) =>
          c.resolvedInto === entry.id &&
          c.status === "merged" &&
          !ids.has(c.id) &&
          // The pipeline merges a report as it reads it and leaves no line.
          (later.has(c.id) || c.createdAt > since),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const c of others) {
      const read = applyNormalization(c.extraction).extraction;
      const e = { ...read, specs: read.specs.filter(isActivitySpec) };
      const lacked = without(factKeys(mergeFacts(had, c, e)), hadKeys);
      const before = factKeys(facts);
      facts = withoutFacts({ ...mergeFacts(facts, c, e), specs: [] }, lacked);
      const kept = [...without(factKeys(facts), before)];
      // Now this report's own, so undoing that merge later takes them out.
      if (kept.length)
        evolution = evolution.map((ev) =>
          ev.intake?.candidateId === c.id
            ? { ...ev, intake: { ...ev.intake, added: [...ev.intake.added, ...kept] } }
            : ev,
        );
    }
  }
  return { ...facts, specs: bare.specs, evolution };
}

/**
 * The reading back in the queue. The entry is remembered as refused by a person: no question,
 * second outlet or re-reading of the post files it there again. The age clock restarts, or an old
 * reading would be set aside on the next sync.
 */
export function takenBack(c: Candidate, entry: Pick<Drone, "id" | "name">, at: string): Candidate {
  const { resolvedInto: _into, resolvedBy: _by, agedOut: _aged, ...rest } = c;
  const { matchId: _match, ...extraction } = c.extraction;
  void [_into, _by, _aged, _match];
  const note = `an analyst took it back out of ${entry.name}`;
  return {
    ...rest,
    status: "pending",
    restoredAt: at,
    refusedEntryId: entry.id,
    refusedBy: "analyst",
    extraction: {
      ...extraction,
      rationale: extraction.rationale ? `${extraction.rationale} · ${note}` : note,
    },
  };
}

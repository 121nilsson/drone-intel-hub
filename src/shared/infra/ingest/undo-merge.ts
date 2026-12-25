import type { Candidate, Drone } from "@/entities/drone/types";
import { isActivitySpec } from "@/entities/drone/activity";
import { factKeys, statedFact, without, withoutFacts } from "@/entities/drone/intake-record";
import { withObservations } from "@/entities/drone/merge-intelligence";
import { mergeFacts } from "./pipeline-actions";
import { applyNormalization } from "./pipeline-internal";

const SHARED = /^(?!claim\||origin\|)/;

/**
 * The pipeline merges a report as it reads it and leaves no line, so the time it was read stands in
 * for the time it was merged. It is earlier than that when the write met a conflict and was made
 * again, and it may be another machine's clock. Counting an earlier report as a later one keeps a
 * fact that report states; the opposite loses it.
 */
const READ_TO_MERGED_MS = 3_600_000;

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
  // The catalogue repair records a merged report's origin on its own, also after the merge.
  const origins = (entry.originClaims ?? []).flatMap((o) =>
    o.candidateId && ids.has(o.candidateId) ? [`origin|${o.candidateId}`] : [],
  );
  if (!mine.length) return origins.length ? withoutFacts(entry, new Set(origins)) : undefined;
  // A figure the repair put back from an earlier reading of the same post goes too: the report is
  // taken off this entry, not only what its latest reading added.
  const posts = new Set(candidates.flatMap((c) => (ids.has(c.id) ? [c.dispatchId] : [])));
  const putBack = entry.specs.flatMap((s) =>
    s.claims.flatMap((c) =>
      c.restored && c.sourceId && posts.has(c.sourceId) ? [`claim|${c.id}`] : [],
    ),
  );
  const bare = withoutFacts(
    entry,
    new Set([...origins, ...putBack, ...mine.flatMap((r) => r.added)]),
  );
  const first = entry.evolution.findIndex((e) => e.intake && ids.has(e.intake.candidateId));
  const since = Date.parse(entry.evolution[first]!.date) - READ_TO_MERGED_MS;
  const later = new Set(entry.evolution.slice(first).map((e) => e.intake?.candidateId));
  let evolution = entry.evolution.filter((e) => !e.intake || !ids.has(e.intake.candidateId));
  // Claims are one report's own; the rest of the entry is worked on without them.
  let facts: Drone = { ...bare, specs: [] };
  const had: Drone = { ...entry, specs: [] };
  const hadKeys = factKeys(had);
  // A part the entry has only as the undone report's was not removed by anybody: until 2026-12-25
  // the row did not say which other reports state it.
  const hadStated = new Set([...hadKeys].map(statedFact));
  // A report a person only recorded as a mention is stored as merged too, by "analyst", and put
  // nothing here.
  const isLater = (c: Candidate) =>
    c.status === "merged" &&
    (later.has(c.id) || (c.resolvedBy === "auto" && Date.parse(c.createdAt) > since));
  // Another reading of the same post, whose own word for a part the undone one had replaced with a
  // fuller one. Only its parts, payloads and sensors are looked at again.
  const samePost = (c: Candidate) =>
    !!c.dispatchId &&
    posts.has(c.dispatchId) &&
    (c.status === "promoted" ||
      (c.status === "merged" && c.resolvedBy === "auto") ||
      entry.evolution.some((e) => e.intake?.candidateId === c.id));
  if ([...without(hadKeys, factKeys(facts))].some((k) => SHARED.test(k))) {
    const others = candidates
      .filter((c) => c.resolvedInto === entry.id && !ids.has(c.id) && (isLater(c) || samePost(c)))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const c of others) {
      const read = applyNormalization(c.extraction).extraction;
      const e = { ...read, specs: read.specs.filter(isActivitySpec) };
      const merge = (d: Drone): Drone =>
        isLater(c) ? mergeFacts(d, c, e) : { ...d, ...withObservations(d, e, c.dispatchId) };
      const lacked = new Set(
        [...without(factKeys(merge(had)), hadKeys)].filter((k) => !hadStated.has(statedFact(k))),
      );
      const before = factKeys(facts);
      facts = withoutFacts({ ...merge(facts), specs: [] }, lacked);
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
 * second outlet or re-reading of the post files it there again. What a model answered was about that
 * entry, so the reading may be asked about another one. The age clock restarts, or an old reading
 * would be set aside on the next sync.
 */
export function takenBack(c: Candidate, entry: Pick<Drone, "id" | "name">, at: string): Candidate {
  const {
    resolvedInto: _into,
    resolvedBy: _by,
    agedOut: _aged,
    adjudicatedAt: _asked,
    adjudicatedSecondAt: _askedAgain,
    nameMatchedAt: _named,
    ...rest
  } = c;
  const { matchId: _match, ...extraction } = c.extraction;
  void [_into, _by, _aged, _asked, _askedAgain, _named, _match];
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

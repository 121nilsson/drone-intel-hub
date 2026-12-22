import type {
  ActivityRecord,
  Candidate,
  Drone,
  ReportedEventSource,
  SpecClaim,
} from "@/entities/drone/types";
import { retractEventSources } from "@/entities/drone/reported-events";
import { keepsItsPlace } from "@/entities/drone/candidate-repeats";
import { heldReviews, restoreReviews } from "@/entities/drone/claim-review";
import { keepUnrepeated, type ReadingPart, type Reread } from "@/entities/drone/reread-keep";
import { imageTextOf } from "@/entities/dispatch/post-text";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { CandidateRepository, DroneRepository } from "@/shared/contracts/repository";
import { canonicalIdOf, catalogueOf } from "@/shared/infra/catalog-view";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline";

/**
 * Let extraction see the catalog without this post's prior contribution. Publish each
 * retraction with its replacement so a failed extraction keeps the original placements and reviews
 * in storage throughout.
 *
 * The extraction sees none of the earlier figures, so it cannot agree with itself. What it left out
 * is judged at commit, against what it did state (reread-keep.ts).
 */
export function stageReanalysis(
  d: RawDispatch,
  original: DroneRepository,
  held?: ReadonlySet<string>,
) {
  const source = d.sourceName + " · " + d.url;
  const at = new Date().toISOString();
  const mine = (c: SpecClaim) =>
    c.extractionEngine !== "analyst" && (c.sourceId === d.id || c.source === source);
  const mineActivity = (r: ActivityRecord) => r.sourceId === d.id || r.source === source;

  const mineEvent = (s: ReportedEventSource) => s.sourceId === d.id || s.source === source;

  function retract(drone: Drone): Drone {
    const events = drone.reportedEvents && retractEventSources(drone.reportedEvents, mineEvent);
    if (
      !drone.specs.some((s) => s.claims.some(mine)) &&
      !drone.activity?.some(mineActivity) &&
      events === drone.reportedEvents
    )
      return drone;
    return {
      ...drone,
      specs: drone.specs.flatMap((s) => {
        if (!s.claims.some(mine)) return [s];
        const claims = s.claims.filter((c) => !mine(c));
        return claims.length ? [{ ...s, claims }] : [];
      }),
      ...(drone.activity ? { activity: drone.activity.filter((r) => !mineActivity(r)) } : {}),
      ...(events ? { reportedEvents: events } : {}),
      updatedAt: at,
    };
  }

  type Replay = (fresh: Drone) => Drone;
  const baseline = new Map(original.list().map((drone) => [drone.id, drone]));
  type Staged = { doc: Drone; writes: Replay[]; isNew?: boolean };
  const staged = new Map<string, Staged>();
  for (const before of baseline.values()) {
    const doc = retract(before);
    if (doc !== before) staged.set(doc.id, { doc, writes: [] });
  }

  const drones: DroneRepository = {
    get: (id) => staged.get(id)?.doc ?? baseline.get(id),
    list: () => [
      ...[...baseline.values()].map((d) => staged.get(d.id)?.doc ?? d),
      ...[...staged.values()].filter((entry) => entry.isNew).map((entry) => entry.doc),
    ],
    upsert(doc, replay) {
      const current = staged.get(doc.id);
      if (current) {
        if (!replay) throw new Error("Reanalysis cannot replace an existing staged system.");
        current.doc = doc;
        current.writes.push(replay);
      } else if (replay) {
        staged.set(doc.id, { doc, writes: [replay] });
      } else {
        if (baseline.has(doc.id))
          throw new Error("Reanalysis cannot overwrite an existing system.");
        staged.set(doc.id, { doc, isNew: true, writes: [] });
      }
    },
    remove: () => {
      throw new Error("Reanalysis does not remove catalog systems.");
    },
    search: original.search.bind(original),
  };

  async function publish(id: string, entry: Staged, now: Reread | undefined) {
    if (entry.isNew) {
      if (original.confirmed) await original.confirmed.create(entry.doc);
      else {
        if (original.get(entry.doc.id))
          throw new Error("The new system ID was taken during reanalysis.");
        original.upsert(entry.doc);
      }
      return;
    }
    const apply = (fresh: Drone) => {
      const reviews = heldReviews(fresh, mine);
      const updated =
        fresh === baseline.get(id)
          ? entry.doc
          : entry.writes.reduce((doc, write) => write(doc), retract(fresh));
      return keepUnrepeated(fresh, restoreReviews(updated, reviews, mine), mine, now);
    };
    if (original.confirmed) {
      await original.confirmed.edit(id, apply);
      return;
    }
    const fresh = original.get(id);
    if (fresh) {
      const next = apply(fresh);
      if (next !== fresh) original.upsert(next, apply);
    }
  }

  // No store writes several documents at once, so a rerun is published one entry at a time and
  // ordered so that a failure midway leaves a duplicate, never a gap: new entries first, then the
  // entries that gain the new reading, and the pure retractions last. A failure throws; the post
  // stays queued and the retry stages from scratch, retracting by sourceId again, so the entries
  // already rewritten are retracted and rewritten the same way and no claim is counted twice.
  const rank = (e: Staged) => (e.isNew ? 0 : e.writes.length > 0 ? 1 : 2);

  return {
    drones,
    /**
     * `reading`: every part of the new reading, filed or not. Without one (the post is no longer
     * relevant: its text is on its way out, and no reader will see it again) nothing machine-read
     * is kept.
     */
    async commit(reading?: readonly ReadingPart[]) {
      const now: Reread | undefined = reading && {
        reading,
        text: d.text,
        imageText: imageTextOf(d) || undefined,
        catalog: catalogueOf(drones),
        canonical: (id) => canonicalIdOf(drones, id),
        held,
        at,
      };
      const order = [...staged.entries()].sort(([, a], [, b]) => rank(a) - rank(b));
      for (const [id, entry] of order) await publish(id, entry, now);
    },
  };
}

/** Reanalysis only stages new outputs. The previous candidates stay visible until commit. */
export function stageReanalysisCandidates(original: CandidateRepository) {
  const outputs = new Map<string, Candidate>();
  const candidates: CandidateRepository = {
    list: () => [...[...outputs.values()].reverse(), ...original.list()],
    add(candidate) {
      outputs.set(candidate.id, candidate);
    },
    update(id, patch) {
      const candidate = outputs.get(id);
      if (!candidate) throw new Error("Reanalysis cannot edit a previous output.");
      outputs.set(id, { ...candidate, ...patch });
    },
    remove(id) {
      outputs.delete(id);
    },
  };
  return {
    candidates,
    commit() {
      for (const candidate of outputs.values()) original.add(candidate);
    },
  };
}

/**
 * The earlier run's candidates are replaced by the new run's. Only marking the pending ones as
 * superseded left every merged and discarded candidate of every earlier run in place - 5,665 of
 * 12,947 stored candidates repeated a later reading of the same post and system. The earlier
 * run's contribution was retracted before the post was read again, so its candidates go too,
 * except the ones that keep their place (candidate-repeats.ts): an analyst's decision, or a
 * candidate that created a catalog entry.
 */
export function supersedeCandidates(
  d: RawDispatch,
  replacements: readonly string[],
  deps: PipelineDeps,
) {
  const current = new Set(replacements);
  const byId = new Map(deps.candidates.list().map((c) => [c.id, c]));
  for (const id of d.candidateIds ?? []) {
    const c = byId.get(id);
    if (c && !keepsItsPlace(c, current)) deps.candidates.remove(id);
  }
}

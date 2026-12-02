import type { ActivityRecord, Drone, SpecClaim } from "@/entities/drone/types";
import { keepsItsPlace } from "@/entities/drone/candidate-repeats";
import { heldReviews, restoreReviews } from "@/entities/drone/claim-review";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { DroneRepository } from "@/shared/contracts/repository";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline";

/**
 * Let extraction see the catalog without this post's prior contribution. Publish each
 * retraction with its replacement so a failed extraction keeps the original placements and reviews
 * in storage throughout.
 */
export function stageReanalysis(d: RawDispatch, original: DroneRepository) {
  const source = d.sourceName + " · " + d.url;
  const at = new Date().toISOString();
  const mine = (c: SpecClaim) =>
    c.extractionEngine !== "analyst" && (c.sourceId === d.id || c.source === source);
  const mineActivity = (r: ActivityRecord) => r.sourceId === d.id || r.source === source;

  function retract(drone: Drone): Drone {
    if (!drone.specs.some((s) => s.claims.some(mine)) && !drone.activity?.some(mineActivity))
      return drone;
    return {
      ...drone,
      specs: drone.specs.flatMap((s) => {
        if (!s.claims.some(mine)) return [s];
        const claims = s.claims.filter((c) => !mine(c));
        return claims.length ? [{ ...s, claims }] : [];
      }),
      ...(drone.activity ? { activity: drone.activity.filter((r) => !mineActivity(r)) } : {}),
      updatedAt: at,
    };
  }

  type Replay = (fresh: Drone) => Drone;
  const baseline = new Map(original.list().map((drone) => [drone.id, drone]));
  const staged = new Map<string, { doc: Drone; writes: Replay[]; isNew?: boolean }>();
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

  return {
    drones,
    async commit() {
      for (const entry of staged.values()) {
        if (!entry.isNew) continue;
        if (original.confirmed) await original.confirmed.create(entry.doc);
        else {
          if (original.get(entry.doc.id))
            throw new Error("The new system ID was taken during reanalysis.");
          original.upsert(entry.doc);
        }
      }
      // Copy the replacement before retiring contributions on entries that received none.
      const existing = [...staged]
        .filter(([, entry]) => !entry.isNew)
        .sort(
          ([, a], [, b]) => Number(Boolean(b.writes.length)) - Number(Boolean(a.writes.length)),
        );
      for (const [id, entry] of existing) {
        const apply = (fresh: Drone) => {
          const reviews = heldReviews(fresh, mine);
          const updated =
            fresh === baseline.get(id)
              ? entry.doc
              : entry.writes.reduce((doc, write) => write(doc), retract(fresh));
          return restoreReviews(updated, reviews, mine);
        };
        if (original.confirmed) {
          await original.confirmed.edit(id, apply);
          continue;
        }
        const fresh = original.get(id);
        if (!fresh) continue; // An explicit catalog deletion during extraction still stands.
        const next = apply(fresh);
        if (next !== fresh) original.upsert(next, apply);
      }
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

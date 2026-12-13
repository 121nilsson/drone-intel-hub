import type { Candidate, Drone } from "@/entities/drone/types";
import type { CandidateRepository, DroneRepository } from "@/shared/contracts/repository";

/**
 * Repositories a known-answer probe runs the pipeline against: a snapshot of the catalogue read
 * once per run, with every write the pipeline makes kept in a per-probe overlay and thrown away.
 * The live repositories are never handed to the pipeline, so a probe cannot write to `drones` or
 * `candidates`; taxonomy candidates and procurements are left out of the probe's dependencies
 * altogether. Pure.
 */

export function snapshotDrones(
  base: readonly Drone[],
): DroneRepository & { writes: () => Drone[] } {
  const byId = new Map(base.map((d) => [d.id, d]));
  const overlay = new Map<string, Drone | null>();
  const current = (): Drone[] => {
    const out: Drone[] = [];
    for (const d of base) {
      const o = overlay.get(d.id);
      if (o === null) continue;
      out.push(o ?? d);
    }
    for (const [id, d] of overlay) if (d && !byId.has(id)) out.push(d);
    return out;
  };
  return {
    list: current,
    get: (id) => {
      const o = overlay.get(id);
      return o === null ? undefined : (o ?? byId.get(id));
    },
    upsert: (d) => {
      overlay.set(d.id, d);
    },
    remove: (id) => {
      overlay.set(id, null);
    },
    search: (query) => {
      const q = query.trim().toLowerCase();
      if (!q) return current();
      return current().filter((d) =>
        [d.name, ...d.aliases].some((n) => n.toLowerCase().includes(q)),
      );
    },
    writes: () => [...overlay.values()].filter((d): d is Drone => d !== null),
  };
}

export function snapshotCandidates(
  base: readonly Candidate[],
): CandidateRepository & { added: () => Candidate[] } {
  const added: Candidate[] = [];
  const patched = new Map<string, Candidate>();
  const removed = new Set<string>();
  const current = () =>
    [...base, ...added].filter((c) => !removed.has(c.id)).map((c) => patched.get(c.id) ?? c);
  return {
    list: current,
    add: (c) => {
      added.push(c);
    },
    update: (id, patch) => {
      const c = current().find((x) => x.id === id);
      if (c) patched.set(id, { ...c, ...patch });
    },
    remove: (id) => {
      removed.add(id);
    },
    added: () => added.map((c) => patched.get(c.id) ?? c),
  };
}

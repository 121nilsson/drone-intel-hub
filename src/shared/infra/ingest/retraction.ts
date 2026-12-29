import type {
  ActivityRecord,
  Candidate,
  Drone,
  LinkCitation,
  ReportedEventSource,
  SpecClaim,
} from "@/entities/drone/types";
import { canonicalId } from "@/entities/drone/identity-group";
import { retractEventSources } from "@/entities/drone/reported-events";
import { keepsItsPlace } from "@/entities/drone/candidate-repeats";
import { heldReviews, restoreReviews } from "@/entities/drone/claim-review";
import {
  withoutObservations,
  withUnansweredObservations,
} from "@/entities/drone/merge-intelligence";
import {
  statedLinks,
  withoutCitations,
  withUnansweredCitations,
} from "@/entities/drone/link-citations";
import { fold } from "@/entities/drone/verification-evidence";
import { keepRuled } from "@/entities/drone/reread-keep";
import type { RawDispatch } from "@/entities/dispatch/types";
import { postText } from "@/entities/dispatch/post-text";
import { BANDS_READER, misreadPoints } from "@/entities/normalization/frequency-text";
import type { CandidateRepository, DroneRepository } from "@/shared/contracts/repository";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline";

/**
 * Let extraction see the catalog without this post's prior contribution. Publish each
 * retraction with its replacement so a failed extraction keeps the original placements and reviews
 * in storage throughout.
 */
export function stageReanalysis(
  d: RawDispatch,
  original: DroneRepository,
  /** Entries the post's candidates went into: one filed from the queue is not in `d.droneIds`. */
  filedOn: ReadonlySet<string> = new Set(),
  /** Whether another report filed on the entry states this single frequency, in MHz. */
  statedElsewhere: (droneId: string, mhz: number) => boolean = () => false,
) {
  const source = d.sourceName + " · " + d.url;
  const at = new Date().toISOString();
  const mine = (c: SpecClaim) =>
    c.extractionEngine !== "analyst" && (c.sourceId === d.id || c.source === source);
  const mineActivity = (r: ActivityRecord) => r.sourceId === d.id || r.source === source;

  const mineEvent = (s: ReportedEventSource) => s.sourceId === d.id || s.source === source;

  // A new entry's parts, payloads and sensors were stored without their post until 2026-12-25. One
  // is this post's when the post was filed on the entry and holds its quote.
  let folded: string | undefined;
  const holds = (quote: string) => (folded ??= fold(postText(d))).includes(fold(quote));
  const mineObservation = (o: { sourceId?: string; evidence?: string }, droneId: string) => {
    if (o.sourceId) return o.sourceId === d.id;
    if (!d.droneIds?.includes(droneId) && !filedOn.has(droneId)) return false;
    return !!o.evidence?.trim() && holds(o.evidence);
  };

  // A band does not say which post gave it. One the earlier frequency reader misread is known by the
  // post's text: a bare figure that this text does not state, and no other report on the entry does.
  let points: Set<number> | undefined;
  const misread = (mhz: number) => (points ??= misreadPoints(postText(d))).has(mhz);
  function withoutMisread(drone: Drone): Drone {
    if ((d.bandsReader ?? 1) >= BANDS_READER || !drone.rf?.length) return drone;
    if (!d.droneIds?.includes(drone.id) && !filedOn.has(drone.id)) return drone;
    const rf = drone.rf.filter((l) => {
      const mhz = l.freqMHz?.[0];
      const bare = l.role === "unknown" && /^[\d.,\s]+[mg]hz$/i.test(l.band);
      if (!bare || mhz === undefined || mhz !== l.freqMHz![1] || !misread(mhz)) return true;
      return statedElsewhere(drone.id, mhz);
    });
    return rf.length === drone.rf.length ? drone : { ...drone, rf };
  }

  const mineCitation = (c: LinkCitation) => c.sourceId === d.id;

  function retract(stored: Drone): Drone {
    const drone = withoutCitations(
      withoutObservations(withoutMisread(stored), (o) => mineObservation(o, stored.id)),
      mineCitation,
    );
    const events = drone.reportedEvents && retractEventSources(drone.reportedEvents, mineEvent);
    if (
      !drone.specs.some((s) => s.claims.some(mine)) &&
      !drone.activity?.some(mineActivity) &&
      events === drone.reportedEvents
    )
      return drone === stored ? stored : { ...drone, updatedAt: at };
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

  // A reading is filed on the entry others were merged into, and the old one may sit on one of them.
  const canon = (id: string) => canonicalId(id, baseline);
  const about = (id: string, reading: readonly Candidate[]) =>
    reading.filter((c) =>
      [c.resolvedInto, c.extraction.matchId].some((on) => !!on && canon(on) === canon(id)),
    );
  const inOwnWords = (quote: string) => fold(d.text).includes(fold(quote));

  async function publish(id: string, entry: Staged, reading: readonly Candidate[]) {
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
      const read =
        fresh === baseline.get(id)
          ? entry.doc
          : entry.writes.reduce((doc, write) => write(doc), retract(fresh));
      // Only where the new reading is about this entry too: elsewhere all of the old one goes.
      const here = about(id, reading);
      const updated = here.length
        ? withUnansweredCitations(
            fresh,
            withUnansweredObservations(
              fresh,
              read,
              answeredBy(reading),
              (o) => mineObservation(o, id),
              holds,
              d.id,
            ),
            statedLinks(
              here.map((c) => c.extraction),
              fresh,
              canon,
            ),
            mineCitation,
            inOwnWords,
            canon,
          )
        : read;
      return keepRuled(fresh, restoreReviews(updated, reviews, mine), mine);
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
    /** `reading` is what the new reading gave, one candidate per system; none when it gave none. */
    async commit(reading: readonly Candidate[] = []) {
      const order = [...staged.entries()].sort(([, a], [, b]) => rank(a) - rank(b));
      for (const [id, entry] of order) await publish(id, entry, reading);
    },
  };
}

/** The lists a reading fills for any system it names. */
const answeredBy = (reading: readonly Candidate[]) =>
  new Set(
    (["components", "payloads", "sensors"] as const).filter((list) =>
      reading.some((c) => c.extraction[list]?.length),
    ),
  );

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
    /** The new reading's candidates, as they stand now. */
    outputs: (): Candidate[] => [...outputs.values()],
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
  deps: Pick<PipelineDeps, "candidates">,
) {
  const current = new Set(replacements);
  const byId = new Map(deps.candidates.list().map((c) => [c.id, c]));
  for (const id of d.candidateIds ?? []) {
    const c = byId.get(id);
    if (c && !keepsItsPlace(c, current)) deps.candidates.remove(id);
  }
}

import type { RawDispatch } from "@/entities/dispatch/types";
import { repairDrone, type RepairKind } from "@/entities/drone/repair";
import type { TaxonomyTerm } from "@/entities/normalization/taxonomy";
import { legacyRelationsToMigrate } from "@/entities/drone/system-hierarchy";
import {
  analystCounterpartPairs,
  familyIndex,
  withoutRelativeCounterparts,
} from "@/entities/drone/relations";
import { isCountedPayload, isMisreadPart } from "@/entities/drone/category-repair";
import { systemNameKeys } from "@/entities/drone/named-part";
import type { DatedEvent } from "@/entities/drone/event-date-repair";
import type { StartingLabels } from "@/entities/drone/starting-data";
import type {
  Candidate,
  Drone,
  OriginAuto,
  PayloadObservation,
  SpecAttribute,
  SpecClaim,
  SupplyComponent,
} from "@/entities/drone/types";
import {
  manufacturerOrigin,
  originFor,
  withholdOrigin,
  withOriginClaim,
  type OriginEvidence,
} from "@/entities/drone/origin-audit";
import { guessedOperators } from "@/entities/drone/operator-audit";
import { canonicalId } from "@/entities/drone/identity-group";
import { organisationIndex } from "@/entities/drone/organisation-country";
import { narrowLinks } from "@/entities/procurement/linking";
import { procurementsFromStoredSpec } from "@/entities/procurement/routing";
import type {
  CandidateRepository,
  DispatchRepository,
  DroneRepository,
  ProcurementRepository,
} from "@/shared/contracts/repository";
import { restoreLostFigures, type RestoredFigure } from "./reread-restore";

/**
 * Applies today's reading rules to the stored catalog (entities/drone/repair.ts), so a fix at
 * the ingest boundary reaches old records too. Deterministic and free, like auto-correct, and a
 * no-op once the catalog matches the rules - safe to run after every sync.
 *
 * `apply: false` is the preview: the same report, nothing written. A run that writes takes at
 * most `maxEntries` entries and leaves the rest for the next run (`deferred`), so a new rule
 * reaches old data over several syncs and never the whole catalogue at once.
 */

export interface RepairEntry {
  droneId: string;
  name: string;
  kind: RepairKind | "procurement" | "links" | "relations" | "reread";
  detail: string;
}

export interface CatalogRepairReport {
  /** Entries whose stored record changes. */
  drones: number;
  /** Procurement records filed from deal figures that were stored as specs. */
  procurementsAdded: number;
  /** Procurement records whose system links were narrowed to the ones their text names. */
  linksNarrowed: number;
  /** Counterpart links removed because they pointed at the entry's own variant, parent or sibling. */
  counterpartsRemoved: number;
  /**
   * What the repair took out of stored records and nothing else holds: the counterpart links, the
   * payload observations, the misread engines, the operators no report states and the outlets and dates its starting data carried, whole, and the events
   * whose date it changed as they were before, so the ledger event can say what they were and a person can put
   * one back.
   */
  removed: {
    counterparts: Array<{ droneId: string; name: string; ids: string[] }>;
    payloads: Array<{ droneId: string; name: string; observations: PayloadObservation[] }>;
    components: Array<{ droneId: string; name: string; parts: SupplyComponent[] }>;
    startingLabels: Array<{ droneId: string; name: string; labels: StartingLabels }>;
    eventDates: Array<{ droneId: string; name: string; events: DatedEvent[] }>;
    operators: Array<{ droneId: string; name: string; codes: string[] }>;
  };
  /** Figures put back that a re-read of their post had taken away (reread-restore.ts). */
  restored: RestoredFigure[];
  entries: RepairEntry[];
  /** Entries a writing run left for a later one because it had reached `maxEntries`. */
  deferred: number;
  /**
   * Origins filled from the reports and actually written (never in preview). The server caller
   * writes one `origin_auto_applied` ledger event for each: this module is not server-only.
   */
  originFills: Array<{ droneId: string; name: string; auto: OriginAuto }>;
}

/** The most origins one run fills, once the origin loop's cap has grown (autonomy/loop-cap.ts). */
export const MAX_ORIGIN_FILLS_PER_RUN = 10;

const amountKey = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

export function repairCatalog(
  drones: DroneRepository,
  procurements: ProcurementRepository,
  opts: {
    apply?: boolean;
    now?: number;
    /** The archived posts, for when a claim's post was published. */
    dispatches?: Pick<DispatchRepository, "list">;
    /**
     * The intake candidates, for the origin each report gave: entries written before origins were
     * recorded get them once, from the candidates that created or fed them (origin-audit.ts).
     */
    candidates?: Pick<CandidateRepository, "list">;
    /**
     * Origins this run may fill: the origin loop's cap from its ledger (`identity:origin`), so a
     * category the breaker paused stops filling. Unset: no limit, for a preview or a script.
     */
    maxOriginFills?: number;
    /**
     * The stored taxonomy, so a propulsion alias mapped on the Taxonomy page fills the entries
     * that already carry it. Unset: the seed terms.
     */
    terms?: readonly TaxonomyTerm[];
    /**
     * The most entries a writing run changes; further entries are counted in `deferred` and
     * taken by a later run, which finds them unchanged. Unset: no limit. A preview is never cut.
     */
    maxEntries?: number;
    /**
     * What the origin count may know: the run's independence context and the posts behind the
     * origin claims (identity/origin-evidence.ts). Unset: an outlet is what counts.
     */
    originEvidence?: OriginEvidence;
    /**
     * The posts whose earlier readings may have lost figures to a re-read, and the held verifier
     * paths. Needs `candidates`. Unset: nothing is put back.
     */
    reread?: { posts: readonly RawDispatch[]; held?: ReadonlySet<string> };
  } = {},
): CatalogRepairReport {
  const apply = opts.apply !== false;
  let fillsLeft = opts.maxOriginFills ?? Infinity;
  const at = new Date(opts.now ?? Date.now()).toISOString();
  const rep: CatalogRepairReport = {
    drones: 0,
    procurementsAdded: 0,
    linksNarrowed: 0,
    counterpartsRemoved: 0,
    removed: {
      counterparts: [],
      payloads: [],
      components: [],
      startingLabels: [],
      eventDates: [],
      operators: [],
    },
    restored: [],
    entries: [],
    deferred: 0,
    originFills: [],
  };
  // Entries whose stored record changes, each once whatever changed in it.
  const changed = new Set<string>();
  const deferred = new Set<string>();
  const maxEntries = apply ? (opts.maxEntries ?? Infinity) : Infinity;
  /** True when this entry must wait for a later run: the run is full and it is not in it yet. */
  const waits = (droneId: string) => {
    if (changed.has(droneId) || changed.size < maxEntries) return false;
    deferred.add(droneId);
    return true;
  };

  // A deal the pipeline already filed from the same post: same post, same figure.
  const filed = new Set(
    procurements.list().map((p) => `${p.sourceId ?? p.source}|${amountKey(p.amount)}`),
  );
  const file = (drone: Drone, spec: SpecAttribute) => {
    for (const p of procurementsFromStoredSpec(drone, spec, at)) {
      const key = `${p.sourceId ?? p.source}|${amountKey(p.amount)}`;
      if (filed.has(key)) continue;
      filed.add(key);
      rep.procurementsAdded++;
      rep.entries.push({
        droneId: drone.id,
        name: drone.name,
        kind: "procurement",
        detail: `${p.amount} from ${p.source}`,
      });
      if (apply) procurements.add(p);
    }
  };

  const published = new Map(
    (opts.dispatches?.list() ?? []).flatMap((p) => (p.publishedAt ? [[p.id, p.publishedAt]] : [])),
  );
  const publishedFor = (c: SpecClaim) => (c.sourceId ? published.get(c.sourceId) : undefined);

  const fed = new Map<string, Candidate[]>();
  for (const c of opts.candidates?.list() ?? [])
    if (c.resolvedInto && (c.status === "promoted" || c.status === "merged"))
      fed.set(c.resolvedInto, [...(fed.get(c.resolvedInto) ?? []), c]);
  // Idempotent: a candidate already recorded adds nothing (withOriginClaim).
  const withReportedOrigins = (drone: Drone): Drone => {
    let next = drone;
    for (const c of fed.get(drone.id) ?? []) {
      const country = originFor(c.extraction, next);
      if (country)
        next = withOriginClaim(next, {
          country,
          source: c.source,
          ...(c.dispatchId ? { sourceId: c.dispatchId } : {}),
          candidateId: c.id,
          at: c.createdAt,
        });
    }
    return next;
  };
  // The organisations' countries as the catalogue stood when the run began: an entry filled from
  // its maker in this run is not evidence for the next one (origin-audit.ts, no chains).
  const orgIndex = organisationIndex(drones.list());
  const systemKeys = systemNameKeys(drones.list());
  // The entries behind each keeper, for what their reports say of its origin.
  const stored = new Map(drones.list().map((d) => [d.id, d]));
  const mergedInto = new Map<string, Drone[]>();
  for (const d of stored.values()) {
    if (!d.mergedInto) continue;
    const keeper = canonicalId(d.id, stored);
    mergedInto.set(keeper, [...(mergedInto.get(keeper) ?? []), d]);
  }
  /** The reports behind what readers see as one entry, whichever of its documents they are filed on. */
  const reportsOf = (drone: Drone): Candidate[] => {
    const keeper = canonicalId(drone.id, stored);
    return [keeper, ...(mergedInto.get(keeper) ?? []).map((d) => d.id)].flatMap(
      (id) => fed.get(id) ?? [],
    );
  };
  const repairOne = (drone: Drone) => {
    const guessed = guessedOperators(drone, reportsOf(drone));
    const r = repairRest(
      guessed.length
        ? { ...drone, operators: drone.operators.filter((o) => !guessed.includes(o)) }
        : drone,
    );
    if (!guessed.length) return { ...r, guessed };
    const detail = `operator ${guessed.join(", ")} taken out: a report mentions the country, no reading on record gives it as a user`;
    return { ...r, guessed, changes: [{ kind: "operators" as const, detail }, ...r.changes] };
  };
  const repairRest = (drone: Drone) => {
    const seeded = withReportedOrigins(drone);
    const added = (seeded.originClaims?.length ?? 0) - (drone.originClaims?.length ?? 0);
    const r = repairDrone(
      seeded,
      publishedFor,
      at,
      fillsLeft > 0,
      manufacturerOrigin(seeded, orgIndex),
      opts.terms,
      { ...opts.originEvidence, orgs: orgIndex, group: mergedInto.get(drone.id) },
      withholdOrigin(seeded, orgIndex, mergedInto.get(drone.id)),
      systemKeys,
    );
    const changes = added
      ? [{ kind: "origin" as const, detail: `${added} report origin(s) recorded` }, ...r.changes]
      : r.changes;
    return { ...r, changes, drone: added && !r.changes.length ? seeded : r.drone };
  };
  for (const drone of drones.list()) {
    const r = repairOne(drone);
    if (!r.changes.length || waits(drone.id)) continue;
    changed.add(drone.id);
    for (const c of r.changes) rep.entries.push({ droneId: drone.id, name: drone.name, ...c });
    if (r.changes.some((c) => c.kind === "payloads"))
      rep.removed.payloads.push({
        droneId: drone.id,
        name: drone.name,
        observations: (drone.payloads ?? []).filter(isCountedPayload),
      });
    if (r.changes.some((c) => c.kind === "components"))
      rep.removed.components.push({
        droneId: drone.id,
        name: drone.name,
        parts: drone.components.filter((c) => isMisreadPart(c, systemKeys)),
      });
    if (r.guessed.length)
      rep.removed.operators.push({ droneId: drone.id, name: drone.name, codes: r.guessed });
    if (r.labels)
      rep.removed.startingLabels.push({ droneId: drone.id, name: drone.name, labels: r.labels });
    if (r.dated)
      rep.removed.eventDates.push({ droneId: drone.id, name: drone.name, events: r.dated });
    for (const s of r.financial) file(drone, s);
    if (!apply) continue;
    drones.upsert({ ...r.drone, updatedAt: at }, (fresh) => {
      // Another writer won the race: repair what it stored, filing any deal figure it holds.
      const again = repairOne(fresh);
      for (const s of again.financial) file(fresh, s);
      return again.changes.length ? { ...again.drone, updatedAt: at } : fresh;
    });
    // Only a fill that is in the stored record counts: a writer that won the race may have
    // filled it, or the reports may no longer agree.
    const auto = drones.get(drone.id)?.originAuto;
    if (auto && auto.at === at) {
      rep.originFills.push({ droneId: drone.id, name: drone.name, auto });
      fillsLeft--;
    }
  }

  if (opts.reread && opts.candidates) {
    rep.restored = restoreLostFigures({ drones, candidates: opts.candidates }, opts.reread.posts, {
      apply,
      take: (id) => {
        if (waits(id)) return false;
        changed.add(id);
        return true;
      },
      held: opts.reread.held,
      ...(opts.terms ? { terms: opts.terms } : {}),
      at,
    });
    for (const r of rep.restored)
      rep.entries.push({
        droneId: r.droneId,
        name: r.name,
        kind: "reread",
        detail: `${r.specKey} ${r.value} from ${r.source}`,
      });
  }

  // A counterpart that is the entry's own variant, parent or sibling is no counterpart: the pipeline
  // wrote one for every system a post named. Taken out before the legacy links are copied into
  // typed relations, or the copy would carry the stale ones over; a link an analyst confirmed stays.
  const cleaned = new Map<string, Drone>();
  {
    const all = drones.list();
    const family = familyIndex(all);
    const analystPairs = analystCounterpartPairs(all);
    for (const drone of all) {
      const r = withoutRelativeCounterparts(drone, family.relativesOf(drone.id), analystPairs, at);
      if (!r.removed.length) continue;
      // Also for an entry that waits: the copy below must not carry a stale link over.
      cleaned.set(drone.id, r.drone);
      if (waits(drone.id)) continue;
      changed.add(drone.id);
      rep.counterpartsRemoved += r.removed.length;
      rep.removed.counterparts.push({ droneId: drone.id, name: drone.name, ids: r.removed });
      rep.entries.push({
        droneId: drone.id,
        name: drone.name,
        kind: "relations",
        detail: `counterpart link removed, the entry's own variant, parent or sibling: ${r.removed.join(", ")}`,
      });
      if (!apply) continue;
      drones.upsert(r.drone, (fresh) => {
        const again = withoutRelativeCounterparts(
          fresh,
          familyIndex(drones.list()).relativesOf(fresh.id),
          analystCounterpartPairs(drones.list()),
          at,
        );
        return again.removed.length ? again.drone : fresh;
      });
    }
  }
  // The legacy links, copied into typed relations; the legacy fields stay for the readers that
  // still use them, and system-hierarchy.ts reads both until they are retired.
  for (const [droneId, add] of legacyRelationsToMigrate(
    drones.list().map((d) => cleaned.get(d.id) ?? d),
    at,
  )) {
    const drone = drones.get(droneId);
    if (!drone || waits(droneId)) continue;
    changed.add(droneId);
    for (const r of add)
      rep.entries.push({
        droneId,
        name: drone.name,
        kind: "relations",
        detail: `${r.kind} → ${r.targetSystemId} (from the legacy link)`,
      });
    if (!apply) continue;
    const merge = (fresh: Drone): Drone => {
      const have = new Set((fresh.relations ?? []).map((r) => `${r.targetSystemId}|${r.kind}`));
      const missing = add.filter((r) => !have.has(`${r.targetSystemId}|${r.kind}`));
      return missing.length
        ? { ...fresh, relations: [...(fresh.relations ?? []), ...missing], updatedAt: at }
        : fresh;
    };
    drones.upsert(merge(drone), merge);
  }

  rep.drones = changed.size;
  rep.deferred = deferred.size;

  const byId = new Map(drones.list().map((d) => [d.id, d]));
  const systemFor = (id: string) => {
    const d = byId.get(id);
    return d ? { name: d.name, id: d.id, aliases: d.aliases } : undefined;
  };
  for (const p of procurements.list()) {
    const next = narrowLinks(p, systemFor);
    if (!next) continue;
    rep.linksNarrowed++;
    rep.entries.push({
      droneId: "",
      name: p.company,
      kind: "links",
      detail: `${p.amount ?? "deal"}: ${(p.systemNames ?? []).join(", ")} → ${(next.systemNames ?? []).join(", ")} (${p.systemIds?.length ?? 0} → ${next.systemIds?.length ?? 0} linked entries)`,
    });
    if (apply) procurements.update(next, (fresh) => narrowLinks(fresh, systemFor) ?? fresh);
  }
  return rep;
}

const REPAIR_LABEL: Record<RepairEntry["kind"], string> = {
  semantic: "attribute(s) re-read with today's rules",
  merged: "attribute(s) folded into their own",
  financial: "deal figure(s) moved out of the specs",
  country: "country spelling(s) normalised",
  activity: "event count(s) moved out of the specs",
  speed: "speed attribute(s) re-read",
  origin: "origin change(s) or report origin(s) recorded",
  brief: "broken brief(s) dropped",
  propulsion: "propulsion famil(ies) filled from the written string",
  sensors: "entr(ies) with sensors filed under their category",
  payloads: "weapon count(s) dropped from payloads",
  components: "misread engine(s) dropped from parts",
  starting_data: "entr(ies) with starting data no longer credited to an outlet",
  event_date: "event date(s) read again from the report's wording",
  operators: "entr(ies) without an operator no report states",
  procurement: "deal(s) filed as procurement",
  links: "deal link set(s) narrowed",
  relations: "relation link(s) copied or counterpart link(s) removed",
  reread: "figure(s) put back that a re-read had dropped",
};

/**
 * The ledger's reading of one applied repair run: how many changes of each kind on how many
 * entries, which entries, and in `before` what was taken out whole (counterpart links, payload
 * observations, misread engines, operators, starting data's labels, events before their date changed), which is what a person needs to put one back. Undefined for a run that changed
 * nothing. Pure; `recordCatalogRepair` writes it.
 */
export function repairLedgerEntry(rep: CatalogRepairReport):
  | {
      before: CatalogRepairReport["removed"];
      after: {
        entries: number;
        byKind: Partial<Record<RepairEntry["kind"], number>>;
        counterpartsRemoved: number;
        payloadsDropped: number;
        componentsDropped: number;
        operatorsDropped: number;
        touched: Array<{ droneId: string; name: string; kinds: RepairEntry["kind"][] }>;
        /** The figures put back, each with what a person needs to reject it. */
        restored?: RestoredFigure[];
        /** Entries left for a later run because this one was full. */
        deferred?: number;
      };
      reason: string;
    }
  | undefined {
  if (!rep.entries.length) return undefined;
  const byKind: Partial<Record<RepairEntry["kind"], number>> = {};
  const touched = new Map<
    string,
    { droneId: string; name: string; kinds: RepairEntry["kind"][] }
  >();
  for (const e of rep.entries) {
    byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
    if (!e.droneId) continue;
    const t = touched.get(e.droneId) ?? { droneId: e.droneId, name: e.name, kinds: [] };
    if (!t.kinds.includes(e.kind)) t.kinds.push(e.kind);
    touched.set(e.droneId, t);
  }
  const payloadsDropped = rep.removed.payloads.reduce((n, p) => n + p.observations.length, 0);
  const componentsDropped = rep.removed.components.reduce((n, c) => n + c.parts.length, 0);
  const operatorsDropped = rep.removed.operators.reduce((n, o) => n + o.codes.length, 0);
  const parts = (Object.keys(byKind) as RepairEntry["kind"][]).map(
    (k) => `${byKind[k]} ${REPAIR_LABEL[k]}`,
  );
  const taken = [
    rep.counterpartsRemoved
      ? `${rep.counterpartsRemoved} counterpart link(s) to an entry's own variant, parent or sibling removed`
      : "",
    payloadsDropped ? `${payloadsDropped} payload observation(s) dropped` : "",
    componentsDropped ? `${componentsDropped} part(s) dropped` : "",
    operatorsDropped ? `${operatorsDropped} operator(s) dropped` : "",
  ].filter(Boolean);
  return {
    before: rep.removed,
    after: {
      entries: rep.drones,
      byKind,
      counterpartsRemoved: rep.counterpartsRemoved,
      payloadsDropped,
      componentsDropped,
      operatorsDropped,
      touched: [...touched.values()],
      ...(rep.restored.length ? { restored: rep.restored } : {}),
      ...(rep.deferred ? { deferred: rep.deferred } : {}),
    },
    reason: `Catalogue repair on ${rep.drones} entr${rep.drones === 1 ? "y" : "ies"}: ${parts.join(", ")}${taken.length ? `. Taken out: ${taken.join(", ")}` : ""}${rep.deferred ? `. ${rep.deferred} more entr${rep.deferred === 1 ? "y" : "ies"} left for the next sync` : ""}`,
  };
}

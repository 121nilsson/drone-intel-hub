import type {
  ClaimIssue,
  Drone,
  DroneScope,
  FlightProfile,
  PayloadObservation,
  SupplyComponent,
  RelationKind,
  SpecAttribute,
  SpecClaim,
  SystemClass,
} from "@/entities/drone/types";
import type { DatedEvent } from "@/entities/drone/event-date-repair";
import type { StartingLabels } from "@/entities/drone/starting-data";
import type { SplitClaim } from "@/entities/drone/variant-split";
import type { DealLinks, Procurement } from "@/entities/procurement/types";

/**
 * What removing a catalog entry would touch, without changing anything.
 *
 * The dossier shows this before the analyst confirms, so the number is a preview of the
 * consequences, not a promise: it counts what exists at the moment of the call.
 */
export interface RemoveDroneReport {
  /** Other catalog entries whose counterpart or variant links pointed at the removed one. */
  unlinked: number;
  /** Candidates that had been promoted or merged into it, now discarded by the analyst. */
  discarded: number;
  /** Feed posts whose provenance listed it. */
  dispatches: number;
}

/** What a change to an attribute over the whole catalogue came to, in stored entries. */
export interface SpecKeyChange {
  changed: number;
  /** Entries the change could not be stored on. Doing it again tries only these. */
  failed: number;
}

/** What dropping an attribute took, per entry, with the place each row had. Only memory holds it. */
export type DroppedSpecs = ReadonlyMap<string, readonly { at: number; spec: SpecAttribute }[]>;

/** The claims filed under a key, over every stored entry that holds it. */
export interface SpecKeyClaims {
  claims: number;
  /** Of those, the ones an analyst has ruled on or entered. */
  reviewed: number;
}

/**
 * Catalog-level operations that span more than one collection.
 *
 * A page asks for the operation - "merge these two entries", "what would removing this
 * touch" - and never assembles the repositories the operation happens to work on. The
 * implementation in `src/shared/infra/catalog-operations.ts` decides that, and the
 * composition root binds them to the live repositories.
 */
export interface CatalogMutations {
  /**
   * Merge `mergeId` into `keepId` as a redirect: the merged entry keeps its own document and
   * every claim, and readers see both as one entry under `keepId`. Returns that entry, or
   * undefined when either id is unknown or they are the same entry.
   */
  merge(keepId: string, mergeId: string, reason?: string): Promise<Drone | undefined>;
  /**
   * Undo a merge: the merged entry becomes its own entry again, claims and all. Returns it, or
   * undefined when it was not merged.
   */
  unmerge(donorId: string): Promise<Drone | undefined>;
  /**
   * Restore an entry the system retired because its name is not a system's (entities/drone/
   * entry-retirement.ts): readers see it again with every claim, and the system never retires it
   * again. It counts as a reversal of the retirement loop's decision. Returns the entry, or
   * undefined when it was not retired.
   */
  restoreEntry(id: string): Drone | undefined;
  /**
   * Put back a payload observation the catalogue repair dropped as a count of weapons, as the
   * ledger's `catalog_repaired` event kept it. The observation is marked kept, so the repair
   * leaves it from then on. Returns the entry, or undefined when the entry is gone.
   */
  restorePayload(droneId: string, observation: PayloadObservation): Drone | undefined;
  /**
   * Put back a part the catalogue repair dropped as a misread engine, as the ledger's
   * `catalog_repaired` event kept it. It is marked kept, so neither the repair nor a re-reading of
   * its post takes it out again. Returns the entry, or undefined when the entry is gone.
   */
  restoreComponent(droneId: string, part: SupplyComponent): Drone | undefined;
  /**
   * Put back an operator the catalogue repair took out as a guess or a misreading, as the ledger's
   * `catalog_repaired` event kept it. It is marked kept, so the repair leaves it from then on.
   * Returns the entry, or undefined when it is gone or an analyst has put that operator back already.
   */
  restoreOperator(droneId: string, code: string): Drone | undefined;
  /**
   * Put back the outlets and dates the catalogue repair took off an entry's starting data, as the
   * `catalog_repaired` event kept them. They are marked kept, so the repair leaves them from then
   * on. Returns the entry, or undefined when it is gone or holds no such starting data any more.
   */
  restoreStartingLabels(droneId: string, labels: StartingLabels): Drone | undefined;
  /**
   * Take back a date the catalogue repair filled, corrected or took off by an event's wording, as the
   * `catalog_repaired` event kept it: the event has the date it had, or none, and events the change
   * had made one are apart again. They are marked, so the repair leaves them from then on. Returns
   * the entry, or undefined when it or the event is gone, or the date was put back already.
   */
  restoreEventDate(droneId: string, dated: DatedEvent): Drone | undefined;
  /**
   * Put back the systems a deal was filed under before the catalogue repair took it off them, as the
   * `catalog_repaired` event kept them. The links are marked the analyst's, so the repair leaves them
   * from then on. Returns the deal, or undefined when it is gone or its links were put back already.
   */
  restoreDealLinks(dealId: string, links: DealLinks): Procurement | undefined;
  /**
   * Put back a counterpart link the catalogue repair removed because the other entry is this
   * one's own variant, parent or sibling. The link becomes the analyst's confirmed relation, which
   * the repair keeps, also while the other entry still holds its own unreviewed copy of the link.
   * Returns the entry, or undefined when either entry is gone or the link is the analyst's already.
   */
  restoreCounterpart(droneId: string, otherId: string): Drone | undefined;
  /** What removing an entry would touch, without changing anything. */
  removalImpact(id: string): RemoveDroneReport;
  /**
   * Remove an entry and everything pointing at it: other entries lose their links to it,
   * feed posts drop it from their provenance, and the candidates that created or fed it
   * become "discarded by the analyst".
   */
  remove(id: string): RemoveDroneReport | undefined;
  addSpecClaim(droneId: string, spec: SpecAttribute, existing: boolean): Promise<Drone>;
  /**
   * Record an analyst's verdict on one spec claim: "confirmed", rejected for an `issue`, or
   * null to clear an earlier verdict. A rejected claim stays on the record but stops feeding
   * consensus. With `correctValue`, the value the analyst says is right is added as a confirmed
   * claim of its own. Returns the updated entry, or undefined when the entry, spec or claim is
   * gone.
   */
  reviewClaim(
    droneId: string,
    specKey: string,
    claim: SpecClaim,
    verdict: ClaimVerdict | null,
    sourcePlacement?: string,
  ): Promise<Drone>;
  /**
   * Record an explicit answer to the finding displayed on the selected claim.
   */
  reviewCorrection(
    droneId: string,
    specKey: string,
    claim: SpecClaim,
    response: CorrectionResponse,
    sourcePlacement: string,
  ): Promise<Drone>;
  /**
   * Move a claim to another attribute of the same system: the claim stays on the record where
   * the post put it but stops counting there, and the figure is filed under the attribute the
   * analyst says it describes. `figure` is the reading in the target attribute ("600 km/h");
   * without it the claim keeps its own number and the target's unit applies.
   */
  moveClaim(
    droneId: string,
    specKey: string,
    claim: SpecClaim,
    targetSpecKey: string,
    figure?: string,
    placement?: { source: string; target: string },
  ): Promise<Drone>;
  /**
   * Move a claim to an attribute of another system. The source claim stays on its entry as
   * rejected evidence, and a confirmed analyst claim is filed under `targetSpecKey` on the target
   * entry. Returns the updated source entry, or undefined when either entry/spec/claim is gone.
   */
  moveClaimToSystem(
    droneId: string,
    specKey: string,
    claim: SpecClaim,
    targetDroneId: string,
    targetSpecKey: string,
    figure?: string,
    placement?: { source: string; target: string },
  ): Promise<Drone>;
  /**
   * Undo a cross-system move: remove the filed copy from the target and clear the source verdict.
   * Returns the updated source entry, or undefined when the source entry is gone.
   */
  undoMoveClaimToSystem(
    droneId: string,
    specKey: string,
    claim: SpecClaim,
    sourcePlacement?: string,
  ): Promise<Drone>;
  /**
   * Record an analyst verdict on an alias claim: approve it into the entry's identity, reject
   * the suggestion, or null to take an earlier verdict back off. Returns the updated entry, or
   * undefined when the entry or claim is gone.
   */
  reviewAlias(
    droneId: string,
    claimId: string,
    verdict: "confirmed" | "rejected" | null,
  ): Drone | undefined;
  /**
   * Bring an alias the system set aside back to the candidates waiting for a decision. It is not a
   * verdict and writes none; the age rules start again from now. Returns the updated entry, or
   * undefined when the entry or claim is gone.
   */
  returnAlias(droneId: string, claimId: string): Drone | undefined;
  /** Register an alias by hand: it is verified immediately, the analyst being the reviewer. */
  addAlias(droneId: string, alias: string): Drone | undefined;
  /**
   * File an alias under its real system: the source claim stays on record as rejected evidence
   * pointing at the move, and the target entry answers to the alias from now on. Returns the
   * updated source entry, or undefined when either entry or the claim is gone.
   */
  moveAlias(sourceDroneId: string, claimId: string, targetDroneId: string): Drone | undefined;
  /**
   * Take a mapping the system made for a spec key back: every entry holding the key gets it on its
   * own again and the key is marked vetoed, so no loop maps it again. The analyst's word outranks
   * the system's. Returns how many entries were restored.
   */
  withdrawSpecKey(key: string): { restored: number };
  /** Show an attribute under another label on every entry that holds the key. */
  renameSpecKey(key: string, label: string): Promise<SpecKeyChange>;
  /** What dropping the key would take, without changing anything. */
  specKeyClaims(key: string): SpecKeyClaims;
  /**
   * Take an attribute and its claims off every entry that holds the key. The answer is the only copy
   * of what went: `restoreSpecKey` puts it back.
   */
  dropSpecKey(key: string): Promise<SpecKeyChange & { dropped: DroppedSpecs }>;
  /**
   * Put back what a drop took, where the entry still lacks the key for that scope: one that came
   * meanwhile is never overwritten. Entries with nothing to put back are not counted.
   */
  restoreSpecKey(dropped: DroppedSpecs): Promise<SpecKeyChange>;
  /** Take an alias move back out: the filed copy leaves the target, the source verdict clears. */
  undoMoveAlias(sourceDroneId: string, claimId: string): Drone | undefined;
  /**
   * Store a typed relation on the entry that depends on the other (a variant on its family), as
   * the analyst's. Only the stored kinds; a duplicate, a link to itself or a variant cycle is
   * refused. Returns the updated source entry, or undefined when refused or either entry is gone.
   */
  linkSystems(
    sourceId: string,
    targetId: string,
    kind: RelationKind,
    role?: string,
  ): Drone | undefined;
  /**
   * Remove every link between two entries, typed and legacy, on both sides and on every entry
   * merged into either - a legacy link left behind would be copied back by the repair. Returns the
   * source entry, or undefined when there was nothing to remove or either entry is gone.
   */
  unlinkSystems(sourceId: string, targetId: string): Drone | undefined;
  /** The analyst's verdict on a suggested relation, or null to clear it. */
  reviewRelation(
    droneId: string,
    claimId: string,
    verdict: "confirmed" | "rejected" | null,
    notes?: string,
  ): Drone | undefined;
  /**
   * Put back a variant relation the system returned to candidate: the relation, the entry's own link
   * and the parent's listing are as they were, and the relation is the analyst's from then on, so
   * the system leaves it. Undefined when it is not returned any more or an entry is gone.
   */
  restoreRelation(droneId: string, claimId: string): Drone | undefined;
  /** What kind of system an entry is (a family, a platform, …), or null to clear it. */
  setSystemClass(droneId: string, systemClass: SystemClass | null): Drone | undefined;
  /**
   * What an entry is in relation to the catalogue's subject (unmanned, counter-UAS, other), or
   * null to clear it. The analyst owns the scope from then on: the scope loop never touches it.
   */
  setScope(droneId: string, scope: DroneScope | null): Drone | undefined;
  /**
   * How an entry flies (ballistic), or null to clear it. Changes which figures the verifier calls
   * plausible. The analyst who sets or clears it owns it (`flightProfileReview`): the
   * flight-profile loop, which sets it from the reports, never touches the entry again.
   */
  setFlightProfile(droneId: string, profile: FlightProfile | null): Drone | undefined;
  /** Turn down a suggested relation, so it is not suggested again. */
  declineRelation(sourceId: string, targetId: string, kind: RelationKind): Drone | undefined;
  /** Record that two entries sharing names are different systems, on both. */
  markDistinct(aId: string, bId: string): Drone | undefined;
  /**
   * The analyst sets the entry's country of origin (ISO 3166-1 alpha-2). Every other country the
   * reports gave is turned down and not proposed again (entities/drone/origin-audit.ts). Accepting
   * a proposal and correcting a wrong origin are the same call.
   */
  setOrigin(droneId: string, origin: string): Drone | undefined;
  /**
   * Split a variant out of an entry that has been carrying it: a new entry named by the first of
   * `aliasClaimIds`, those aliases and `claims` moved onto it the way a single move does, and the
   * new entry linked as a variant of this one. Returns the new entry, or undefined when the entry
   * or the naming alias is gone.
   */
  splitVariant(
    droneId: string,
    aliasClaimIds: readonly string[],
    claims: readonly SplitClaim[],
  ): Promise<Drone | undefined>;
}

export type ClaimVerdict =
  { verdict: "confirmed" } | { verdict: "rejected"; issue: ClaimIssue; correctValue?: string };

export type CorrectionResponse =
  | { outcome: "confirm_original" }
  | { outcome: "reject_without_replacement"; issue?: "value" | "unit" }
  | { outcome: "accept_proposal"; sourceChecked?: boolean }
  | {
      outcome: "enter_replacement";
      value: string;
      issue?: "value" | "unit";
      sourceChecked?: boolean;
    };

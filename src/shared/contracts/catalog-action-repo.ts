import type { Drone } from "@/entities/drone/types";

export type CatalogActionStatus = "intent" | "applied" | "reverted" | "failed";

export interface CatalogActionTarget {
  collection: "drones";
  id: string;
}

/**
 * One whole-document write: put `doc` (an insert when the document is absent), or delete it when
 * `doc` is null. `expectedRevision` is the revision the writer read; null means "absent".
 */
export interface CatalogOp {
  collection: "drones";
  id: string;
  expectedRevision: number | null;
  doc: Drone | null;
}

/** What an action writes, and once applied the revision each target was left at (null: absent). */
export interface CatalogForward {
  ops: CatalogOp[];
  left?: Record<string, number | null>;
}

/** The documents as they were before the action: restoring them undoes it. */
export interface CatalogInverse {
  ops: CatalogOp[];
}

export interface NewCatalogAction {
  kind: string;
  actor: string;
  targets: CatalogActionTarget[];
  /** What must stay true while the action stands; a later check blames an action by these. */
  postconditions: unknown;
  forward: CatalogForward;
  inverse: CatalogInverse;
  evidence: unknown;
}

export interface CatalogAction extends NewCatalogAction {
  id: string;
  at: string;
  status: CatalogActionStatus;
  ledgerEventId: string | null;
  revertedAt: string | null;
  revertedBy: string | null;
}

/**
 * Port for the catalogue action journal (migrations/030). Methods throw on a storage failure.
 * Status moves only intent -> applied | failed and applied -> reverted; a move from any other
 * status changes nothing and reports false.
 */
export interface CatalogActionRepo {
  /** Write the intent row and return its id. */
  begin(action: NewCatalogAction): Promise<string>;
  markApplied(id: string, left: Record<string, number | null>): Promise<boolean>;
  markFailed(id: string, reason: string): Promise<boolean>;
  markReverted(id: string, by: string): Promise<boolean>;
  /** Point the action at the ledger event that records it. */
  linkLedgerEvent(id: string, eventId: string): Promise<void>;
  get(id: string): Promise<CatalogAction | null>;
  /** Actions still in `intent`, oldest first. */
  openIntents(): Promise<CatalogAction[]>;
}

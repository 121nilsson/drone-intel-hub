import type { AutonomyEvent } from "@/shared/contracts/verification";

/** One ledger row as the domain hands it over: already trimmed to the column limits. */
export interface LedgerRecord {
  action: string;
  actor: string;
  actorKind: string;
  targetCollection: string;
  targetId: string;
  category: string | null;
  verdict: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  checks: unknown;
  confidence: number | null;
  reversible: boolean;
  correlationId: string | null;
}

/** One page of the ledger: newest first, optionally narrowed to kinds and to one target. */
export interface LedgerPageQuery {
  actions?: readonly string[];
  /** Matches `target_id` equal to it, or starting with `target/` (drone targets are `<id>/<more>`). */
  target?: string;
  /** The `nextCursor` of the previous page. Opaque to callers. */
  before?: string;
  /** Already clamped by the caller. */
  limit: number;
}

export interface LedgerPage {
  events: AutonomyEvent[];
  /** Pass as `before` for the next page; null when there are no older events. */
  nextCursor: string | null;
}

/**
 * Port for the autonomy ledger (migrations/018). Methods throw on a storage failure; the ledger's
 * best-effort policy (log and drop) lives in the caller, not here.
 */
export interface LedgerRepo {
  /** Append one event and return its id (null when the adapter keeps no rows). */
  append(record: LedgerRecord): Promise<string | null>;
  /**
   * Keep the newest `keep` rows among the given heartbeat kinds. A row another event points back
   * at (`reversed_by`) is never removed, and rows of other kinds are never touched.
   */
  pruneHeartbeats(kinds: readonly string[], keep: number): Promise<void>;
  /**
   * Link a withdrawal to the event it undoes: set `reversed_by` on the newest `appliedAction`
   * event for the same target that has none and is not newer than the newest `withdrawalAction`
   * event for that target. Nothing matches, nothing changes.
   */
  markReversed(
    withdrawalAction: string,
    appliedAction: string,
    targetCollection: string,
    targetId: string,
  ): Promise<void>;
  /** The newest events, newest first. `limit` is already clamped by the caller. */
  recent(limit: number): Promise<AutonomyEvent[]>;
  /**
   * The newest events of the given kinds, newest first. A loop that remembers what it did reads
   * its own kinds here, so a busy ledger of other kinds never pushes its memory out of the window.
   */
  byActions(actions: readonly string[], limit: number): Promise<AutonomyEvent[]>;
  /**
   * A page of the whole table, newest first. The cursor orders by (time, id), so rows that share a
   * timestamp are neither skipped nor repeated between pages.
   */
  page(query: LedgerPageQuery): Promise<LedgerPage>;
  /**
   * Event count per action over the whole table, optionally for one target (same match as `page`)
   * and optionally only the events at or after `since` (an ISO time).
   */
  countsByAction(target?: string, since?: string): Promise<Record<string, number>>;
}

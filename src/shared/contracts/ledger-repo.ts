import type { AutonomyEvent, AutonomyEventKind } from "@/shared/contracts/verification";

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

/** `taken_back`: a later decision undid it. `undoable`: the Ledger page can undo it now. */
export const LEDGER_STATES = ["taken_back", "undoable"] as const;
export type LedgerState = (typeof LEDGER_STATES)[number];

/**
 * The kinds whose rows carry an undo on the Ledger page. Other reversible decisions are taken back
 * by their own loop, or on the system's page.
 */
export const LEDGER_UNDO_KINDS: readonly AutonomyEventKind[] = [
  "candidate_auto_merged",
  "relation_auto_demoted",
  "maker_quote_added",
  "verifier_path_held",
  "entailment_hold_applied",
  "figure_kind_held",
  "external_answer_added",
  "archive_posts_requeued",
  "pages_dated",
  "incidents_read",
  "incidents_put_back",
  "incidents_withdrawn",
  "image_copies_found",
  "people_filter_set_aside",
  "people_filter_version_adopted",
  "junk_filter_set_aside",
  "junk_filter_version_adopted",
  "picture_kind_set_aside",
  "picture_kind_version_adopted",
  "catalog_repaired",
];

/** What narrows both the rows and the totals, so a total always counts the rows it stands for. */
export interface LedgerNarrowing {
  /** The loop that decided, as `facets` names it. */
  loop?: string;
  state?: LedgerState;
  /**
   * Leave out the runs that changed nothing: a heartbeat whose own row records no change. What such
   * a run led to has rows of its own.
   */
  changesOnly?: boolean;
}

/** What the ledger can be narrowed to, counted over the whole table (or one target). */
export interface LedgerFacets {
  /** Decisions per loop: the actor without its model and without the verifier's version. */
  loops: Record<string, number>;
  /** Runs that changed nothing, per local day ("2026-12-22"). */
  quietDays: Record<string, number>;
}

/** One page of the ledger: newest first, optionally narrowed to kinds and to one target. */
export interface LedgerPageQuery extends LedgerNarrowing {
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
  countsByAction(
    target?: string,
    since?: string,
    narrow?: LedgerNarrowing,
  ): Promise<Record<string, number>>;
  /** The loops and the quiet runs per day in the given time zone. Absent without a database. */
  facets?(timeZone: string, target?: string): Promise<LedgerFacets>;
}

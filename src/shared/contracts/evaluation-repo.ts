import type { ControlledRow } from "@/entities/drone/audit";

/**
 * Persistence ports of the evaluation slot (docs/architecture.md). Each role is what one caller
 * needs and nothing more; `EvaluationRepo` is their composition, so a fake in a test implements
 * only the roles the code under test uses. The domain modules in shared/infra/evaluation own the
 * decisions (scoring, sampling, who may approve what); an adapter owns the statements.
 *
 * Fixtures and reports cross the port as plain JSON values (`unknown` / records): their shape is
 * the evaluation module's, and storage does not need to know it.
 */

/** The single-writer lock around a corpus or report job. A failed claim throws. */
export interface EvaluationLock {
  /** Takes the named lock for `ttlMs` unless another holder's has not expired. True when taken. */
  tryClaim(name: string, ttlMs: number): Promise<boolean>;
  release(name: string): Promise<void>;
}

/** The corpus version a run is pinned to, and its bump when a harvest adds fixtures. */
export interface CorpusVersions {
  /** The highest recorded version, 0 when nothing is harvested yet. */
  pinnedVersion(): Promise<number>;
  recordVersion(version: number, note: string): Promise<void>;
}

/** The latest stored version of one fixture id, whatever its origin and status. */
export interface LatestFixtureRow {
  id: string;
  version: number;
  kind: "positive" | "negative";
  fixture: unknown;
  status: string;
  origin: string;
  decidedBy: string | null;
}

/** Importing the git-tracked corpus files as approved fixtures. */
export interface GitCorpusStore {
  latestFixtures(): Promise<LatestFixtureRow[]>;
  insertGitFixture(row: {
    id: string;
    kind: "positive" | "negative";
    fixture: unknown;
  }): Promise<void>;
  /**
   * In one transaction: marks the named approved, undecided git_import or agreement version
   * superseded and stores the fixture as the next one, as git_import. False when that row is no
   * longer so.
   */
  supersedeGitFixture(row: {
    id: string;
    version: number;
    kind: "positive" | "negative";
    fixture: unknown;
  }): Promise<boolean>;
}

/** Writing fixtures harvested from agreement. */
export interface HarvestStore {
  fixtureIdExists(id: string): Promise<boolean>;
  insertHarvestedFixture(row: { id: string; version: number; fixture: unknown }): Promise<void>;
}

/** What the AI adjudicator reads and writes in the corpus. */
export interface AdjudicationStore {
  /** Ids of every fixture the adjudication has already filed. */
  adjudicatedIds(): Promise<string[]>;
  insertAdjudicatedPositive(row: {
    id: string;
    fixture: unknown;
    status: string;
    decidedAt: Date | null;
    decidedBy: string | null;
  }): Promise<void>;
  insertAdjudicatedNegative(row: { id: string; fixture: unknown }): Promise<void>;
  /** Analyst decisions on adjudicated positives: how many per final status. */
  analystTally(): Promise<{ status: string; n: number }[]>;
  /** Approvals the adjudicator made on its own go back to pending. */
  revokeAutonomousApprovals(): Promise<void>;
}

/** A stored external known answer (origin 'external', loop evaluation:external). */
export interface ExternalAnswerRow {
  id: string;
  /** approved: in force; superseded: its source stopped saying it; rejected: the owner took it back. */
  status: string;
  fixture: unknown;
  observedAt: Date;
  decidedAt: Date | null;
  decidedBy: string | null;
}

/** The external known answers: written by the loop, withdrawn by it or by the owner. */
export interface ExternalAnswerStore {
  /** The latest version of every external answer, in any status, newest first. */
  externalAnswers(): Promise<ExternalAnswerRow[]>;
  /**
   * Stores an approved external answer, as a new version when its latest one was superseded; false
   * when it is in force or was rejected.
   */
  insertExternalAnswer(row: { id: string; fixture: unknown; decidedBy: string }): Promise<boolean>;
  /** Withdraws an approved external answer; false when it was not approved any more. */
  withdrawExternalAnswer(
    id: string,
    status: "superseded" | "rejected",
    decidedBy: string,
  ): Promise<boolean>;
}

/** A corpus row as the review panel lists it. */
export interface CorpusFixtureRow {
  id: string;
  version: number;
  kind: "positive" | "negative";
  origin: string;
  observedAt: Date;
  fixture: unknown;
}

/** The analyst's queue of fixtures and their decisions. */
export interface PendingFixtureStore {
  countPending(): Promise<number>;
  listPending(limit: number): Promise<CorpusFixtureRow[]>;
  countAutoApproved(): Promise<number>;
  listAutoApproved(limit: number): Promise<CorpusFixtureRow[]>;
  /**
   * Sets the analyst's decision on a still-pending row, or on one the adjudicator approved on
   * its own. True when a row changed.
   */
  decide(id: string, version: number, status: "approved" | "rejected"): Promise<boolean>;
}

export interface StoredReport {
  id: string;
  generatedAt: Date;
  report: Record<string, unknown>;
}

/** Evaluation reports: written by a run, read by the health comparison and the trends. */
export interface EvaluationReportStore {
  insertReport(row: {
    id: string;
    generatedAt: string;
    seed: number;
    sampleSize: number;
    corpusVersion: number;
    report: unknown;
  }): Promise<void>;
  /** The newest report, or null when none is stored. */
  latestReport(): Promise<Record<string, unknown> | null>;
  /** The newest `limit` reports, oldest first. */
  newestReportsAscending(limit: number): Promise<Pick<StoredReport, "generatedAt" | "report">[]>;
  /** The newest `limit` reports, newest first. */
  recentReports(limit: number): Promise<StoredReport[]>;
}

/** A `verification_audit` row as the seed-set measurement reads it. */
export interface SeedAuditRow extends ControlledRow {
  in_seed: boolean;
  spec_key: string;
  spec_label: string;
  value: string;
  post_text: string | null;
  answer: "yes" | "no" | "cannot_tell" | null;
  obviously_wrong: boolean;
}

/**
 * Read-only access to the frozen audit seed set. Its own port on `serverServices().seedAudit`,
 * not part of EvaluationRepo: nothing that learns may read it (docs/architecture.md), and only
 * seed-agreement.server.ts does. src/test/seed-audit-isolation.test.ts pins who may touch it.
 */
export interface SeedAuditReader {
  /** Every audit row, or null when the backend has no database. */
  seedAuditRows(): Promise<SeedAuditRow[] | null>;
}

export interface EvaluationRepo
  extends
    EvaluationLock,
    CorpusVersions,
    GitCorpusStore,
    HarvestStore,
    AdjudicationStore,
    PendingFixtureStore,
    ExternalAnswerStore,
    EvaluationReportStore {}

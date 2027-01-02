import { directions, type BudgetStatus } from "./ai-budget";
/**
 * What is worth telling a person, from what the system already records. Pure: the infra layer reads
 * the ledger, the job log, the loop caps, the cost ceilings and the backup runs and hands them over
 * in the plain shapes below, so this module imports nothing outside entities/ops.
 *
 * Two classes. An alert says a person is needed or a loop has stopped. The record says what the
 * system decided, each from its ledger event with its reason. A reason can carry words taken from
 * a post, which is third-party text: it is data here, never markup (the feed escapes it) and never
 * part of a title.
 */

import { BACKUP_OVERDUE_MS, backupStanding, type BackupRun } from "./backup";

/** The ledger columns this module reads. `AutonomyEvent` is assignable to it. */
export interface NotableEvent {
  id: string;
  at: string;
  action: string;
  targetCollection?: string;
  targetId: string;
  reason?: string;
  reversedBy?: string;
}

export interface JobHealth {
  name: string;
  label: string;
  /** The shortest gap between two ticks of its schedule. */
  periodMs: number;
  /** The newest start, whatever came of it. Absent: never ran or runs now, so it cannot be late. */
  lastStartedAt?: string;
  /** Runs that failed, newest first and uninterrupted by a good run (skips and runs under way do not count). */
  failedStreak: number;
  lastFailedAt?: string;
  lastError?: string;
  /**
   * What it has given, for a job that is switched on: absent for one that is off, not configured or
   * paused by its reversal rate (which has an alert of its own).
   */
  output?: {
    /** The first run on record, or when the job was switched on if that is later. */
    firstAt: string;
    /** The newest run since then that did its work; one with nothing to do is one. */
    lastOkAt?: string;
    /** What the newest finished run said. */
    lastSaid?: string;
  };
}

export interface PausedLoop {
  category: string;
  reason: string;
}

export interface CeilingUse {
  name: string;
  used: number;
  ceiling: number;
  unit: string;
  /** When it starts again, ISO; absent: at midnight UTC. */
  resets?: string;
}

/**
 * A reading that failed: what it was, and how the keys of the alerts it can raise begin. Such an alert
 * is unknown, which is not the same as cleared.
 */
export interface UnreadSource {
  what: string;
  alerts: readonly string[];
}

/** How the keys of the alerts begin, by the field of the input they are raised from. */
export const ALERTS_FROM = {
  jobs: ["alert:job-"],
  paused: ["alert:loop-paused:"],
  ceilings: ["alert:ceiling:"],
  providerOutage: ["alert:provider-outage"],
  backups: ["alert:backup-"],
  budgets: ["alert:ai-budget:"],
  rereadHold: ["alert:reread-held:"],
  collectionStall: ["alert:collection-stalled"],
} as const satisfies Partial<Record<keyof NotableInput, readonly string[]>>;

export interface NotableInput {
  budgets?: readonly (BudgetStatus | { account: string; provider: string; error: string })[];
  now: Date;
  events: readonly NotableEvent[];
  jobs: readonly JobHealth[];
  paused: readonly PausedLoop[];
  ceilings: readonly CeilingUse[];
  /** Set while the sync is backing off after a provider-level outage (rate limit, credits, auth, down). */
  providerOutage?: { until: string; level: number };
  /** What the backup service recorded (`backup_runs`), newest first. Absent: not read. */
  backups?: readonly BackupRun[];
  /**
   * Set while the archive re-read under the current pipeline version is held because the
   * known-answer probes read worse than under the previous one.
   */
  rereadHold?: { pipeline: string; since: string; until: string };
  /**
   * Set while the newest source sync that ran ended as an alert: collection has stopped (see
   * `collectionStall`). `since` is the first sync of that unbroken run of alerts among the runs
   * read (the job log returns the newest 20 a task), so a long stall began earlier than it says.
   */
  collectionStall?: { since: string; summary: string };
  /** The readings that failed, whose fields above are empty for that reason only. */
  unread?: readonly UnreadSource[];
}

/**
 * Everything that could not be read, a single provider's budget too: that one comes back as a row with
 * an error, which is an alert of its own and hides whether its quota is still spent. Its account is
 * known all the same when another provider on it was read.
 */
export function unreadSources(input: NotableInput): UnreadSource[] {
  const read = new Set(
    (input.budgets ?? []).flatMap((row) => ("error" in row ? [] : [row.account])),
  );
  const budgets = (input.budgets ?? []).flatMap((row): UnreadSource[] =>
    "error" in row
      ? [
          {
            what: `the budget of ${row.provider}`,
            alerts: [
              ...(read.has(row.account) ? [] : [`alert:ai-budget:account:${row.account}:`]),
              `alert:ai-budget:provider:${row.provider}:`,
            ],
          },
        ]
      : [],
  );
  return [...(input.unread ?? []), ...budgets];
}

export type NotableClass = "alert" | "record";

export interface NotableItem {
  /** Stable: the same thing keeps the same id, so a reader or the notifier sees it once. */
  id: string;
  /** What the notifier tracks across runs; alerts only (an alert id is its key). */
  key: string;
  class: NotableClass;
  /** ISO time: when the thing happened, or for an alert, when the evidence arose. */
  at: string;
  title: string;
  summary: string;
  /** A path in the app, starting with "/". */
  link: string;
  /** The ledger kind of a record item. */
  action?: string;
}

/** A job is late when its newest start is older than this many of its own periods. */
export const OVERDUE_PERIODS = 2;
export const FAILED_STREAK_ALERT = 2;
/** A job that is on and has given nothing for this long, and one period more, has stopped working. */
export const IDLE_MS = 7 * 86_400_000;

const SUMMARY_MAX = 300;

const clip = (s: string, max = SUMMARY_MAX) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

const minutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m < 120) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
};

/**
 * A job that runs on time and achieves nothing: gap collection skipped 28 of 28 runs in a week for
 * want of a search provider, and no page said so. One rule for every job. A job that already has an
 * alert of its own is left to that one.
 */
function idleAlert(j: JobHealth, now: Date): NotableItem | undefined {
  if (!j.output) return undefined;
  const { firstAt, lastOkAt, lastSaid } = j.output;
  const from = Date.parse(lastOkAt ?? firstAt);
  const limit = IDLE_MS + j.periodMs;
  if (!Number.isFinite(from) || now.getTime() - from <= limit) return undefined;
  const since = `${(lastOkAt ?? firstAt).slice(0, 16).replace("T", " ")} UTC`;
  return {
    id: `alert:job-idle:${j.name}`,
    key: `alert:job-idle:${j.name}`,
    class: "alert",
    at: new Date(from + limit).toISOString(),
    title: `Job gives nothing: ${j.label}`,
    summary: clip(
      `${j.name} is on and ${lastOkAt ? `last did its work ${since}` : `has done no work in any run since ${since}`}.${lastSaid ? ` Its last run said: ${lastSaid}` : ""}`,
    ),
    link: "/operations#jobs",
  };
}

export function jobAlerts(jobs: readonly JobHealth[], now: Date): NotableItem[] {
  const out: NotableItem[] = [];
  /** One cause is one alert: without an AI key every job that asks a model says the same thing. */
  const saying = new Map<string, NotableItem>();
  for (const j of jobs) {
    const before = out.length;
    if (j.failedStreak >= FAILED_STREAK_ALERT) {
      out.push({
        id: `alert:job-failing:${j.name}`,
        key: `alert:job-failing:${j.name}`,
        class: "alert",
        at: j.lastFailedAt ?? now.toISOString(),
        title: `Job failing: ${j.label}`,
        summary: clip(
          `${j.name} has failed its last ${j.failedStreak} runs${j.lastError ? `; the last said: ${j.lastError}` : ""}.`,
        ),
        link: "/operations#jobs",
      });
    }
    if (j.lastStartedAt) {
      const age = now.getTime() - Date.parse(j.lastStartedAt);
      if (Number.isFinite(age) && age > OVERDUE_PERIODS * j.periodMs) {
        out.push({
          id: `alert:job-overdue:${j.name}`,
          key: `alert:job-overdue:${j.name}`,
          class: "alert",
          at: new Date(Date.parse(j.lastStartedAt) + j.periodMs).toISOString(),
          title: `Job overdue: ${j.label}`,
          summary: clip(
            `${j.name} last started ${minutes(age)} ago; it runs every ${minutes(j.periodMs)}.`,
          ),
          link: "/operations#jobs",
        });
      }
    }
    const idle = out.length === before ? idleAlert(j, now) : undefined;
    if (!idle) continue;
    const said = j.output?.lastSaid ?? "";
    const same = said ? saying.get(said) : undefined;
    if (same) same.summary = clip(`${j.name} too. ${same.summary}`);
    else {
      out.push(idle);
      if (said) saying.set(said, idle);
    }
  }
  return out;
}

/**
 * A failed or interrupted last run, a last dump that did not restore, and no dump for 36 hours.
 * Nothing while the backup service has never written a row: a `npm run dev` without it is not an
 * alarm, and the Operations page says that no backup has run.
 */
export function backupAlerts(runs: readonly BackupRun[], now: Date): NotableItem[] {
  if (runs.length === 0) return [];
  const s = backupStanding(runs, now);
  const out: NotableItem[] = [];
  const link = "/operations#backups";
  if (s.state === "failed" && s.lastFinished) {
    out.push({
      id: "alert:backup-failed",
      key: "alert:backup-failed",
      class: "alert",
      at: s.lastFinished.finishedAt ?? s.lastFinished.startedAt,
      title: "Backup failed",
      summary: clip(s.sentence),
      link,
    });
  }
  if (s.state === "unverified" && s.lastFinished) {
    out.push({
      id: "alert:backup-unverified",
      key: "alert:backup-unverified",
      class: "alert",
      at: s.lastFinished.finishedAt ?? s.lastFinished.startedAt,
      title: "Backup did not restore",
      summary: clip(s.sentence),
      link,
    });
  }
  if (s.overdue) {
    out.push({
      id: "alert:backup-overdue",
      key: "alert:backup-overdue",
      class: "alert",
      at: s.lastDump
        ? new Date(Date.parse(s.lastDump.startedAt) + BACKUP_OVERDUE_MS).toISOString()
        : now.toISOString(),
      title: "Backup overdue",
      summary: clip(
        s.lastDump
          ? `No database dump for ${minutes(now.getTime() - Date.parse(s.lastDump.startedAt))}; one is expected every night. Is the backup service running?`
          : "The backup service has run but no dump exists.",
      ),
      link,
    });
  }
  return out;
}

export function notableAlerts(input: NotableInput): NotableItem[] {
  const now = input.now.toISOString();
  const out = jobAlerts(input.jobs, input.now);
  out.push(...backupAlerts(input.backups ?? [], input.now));
  const budgetKeys = new Set<string>();
  for (const row of input.budgets ?? []) {
    const alert = (key: string, title: string, summary: string) => {
      const id = "alert:ai-budget:" + key;
      if (budgetKeys.has(id)) return;
      budgetKeys.add(id);
      out.push({ id, key: id, class: "alert", at: now, title, summary, link: "/ai-performance" });
    };
    if ("error" in row) {
      alert("error:" + row.provider, row.provider + " budget paused", row.error);
      continue;
    }
    for (const direction of directions) {
      const { daily, rawRemaining } = row.limits[direction];
      if (daily?.remaining === 0)
        alert(
          "account:" + row.account + ":" + direction,
          row.account + " " + direction + " exhausted",
          "Next reset " + (daily.weeklyRemaining === 0 ? row.nextWeek : row.nextDay),
        );
      if (rawRemaining === 0)
        alert(
          "provider:" + row.provider + ":" + direction,
          row.provider + " raw " + direction + " exhausted",
          "Next reset " + row.nextDay,
        );
    }
  }
  for (const p of input.paused) {
    out.push({
      id: `alert:loop-paused:${p.category}`,
      key: `alert:loop-paused:${p.category}`,
      class: "alert",
      at: now,
      title: `Loop paused: ${p.category}`,
      summary: clip(
        `The ${p.category} loop applies nothing: ${p.reason}. What it applied in the last day was taken back.`,
      ),
      link: "/ledger",
    });
  }
  for (const c of input.ceilings) {
    if (c.ceiling > 0 && c.used >= c.ceiling) {
      out.push({
        id: `alert:ceiling:${c.name}`,
        key: `alert:ceiling:${c.name}`,
        class: "alert",
        at: now,
        title: `Daily ceiling reached: ${c.name}`,
        summary: clip(
          `${c.used} of ${c.ceiling} ${c.unit} used today; the work it pays for waits until ${c.resets ? `${c.resets.slice(0, 16).replace("T", " ")} UTC` : "the next UTC day"}, or goes to another provider.`,
        ),
        link: "/operations#ceilings",
      });
    }
  }
  if (input.rereadHold) {
    out.push({
      id: `alert:reread-held:${input.rereadHold.pipeline}`,
      key: `alert:reread-held:${input.rereadHold.pipeline}`,
      class: "alert",
      at: now,
      title: "New pipeline version reads the known answers worse",
      summary: clip(
        `Posts whose answer is known read worse under ${input.rereadHold.pipeline} than under the version the archive is in. New posts are read by it; the re-read of the archive is held since ${input.rereadHold.since.slice(0, 16).replace("T", " ")} UTC and starts by itself by ${input.rereadHold.until.slice(0, 16).replace("T", " ")} UTC at the latest, sooner when the probes read no worse.`,
      ),
      link: "/ledger?kind=pipeline_reread_held",
    });
  }
  if (input.collectionStall) {
    out.push({
      id: "alert:collection-stalled",
      key: "alert:collection-stalled",
      class: "alert",
      at: input.collectionStall.since,
      title: "Few or no new reports are collected",
      summary: clip(
        `${input.collectionStall.summary} Found by every sync since ${input.collectionStall.since.slice(0, 16).replace("T", " ")} UTC. A stopped source resumes when its pause ends or when it is switched on again on the Sources page; one out of reach is asked again on its next turn.`,
      ),
      link: "/sources",
    });
  }
  if (input.providerOutage && Date.parse(input.providerOutage.until) > input.now.getTime()) {
    out.push({
      id: "alert:provider-outage",
      key: "alert:provider-outage",
      class: "alert",
      at: now,
      title: "Providers failing",
      summary: clip(
        `The last sync stopped on a provider outage (rate limit, credits, auth or down) and is backing off until ${input.providerOutage.until.slice(0, 16).replace("T", " ")} UTC; ${input.providerOutage.level} run(s) in a row.`,
      ),
      link: "/operations",
    });
  }
  return out;
}

/** Applied kinds that are told as decisions, with the sentence that names them. */
export const RECORD_TITLES: Readonly<Record<string, string>> = {
  candidate_auto_promoted: "New system added",
  merge_auto_applied: "Entries merged",
  split_auto_applied: "Variant split off",
  family_class_auto_applied: "Entry classed a family",
  scope_auto_applied: "Entry scoped",
  flight_profile_auto_applied: "Ballistic flight profile set",
  entry_auto_retired: "Entry retired",
  origin_fill_recounted: "Origin fill taken back on a recount",
  alias_auto_applied: "Alias approved",
  alias_auto_demoted: "Stored alias returned to candidate",
  relation_auto_applied: "Variant relation approved",
  relation_auto_demoted: "Stored variant relation returned to candidate",
  catalog_repaired: "Catalogue repaired",
  verifier_path_held: "Verifier pass path held",
};

/** Withdrawals that are one claim's vote or correction: counted in the digest, not listed. */
const PER_CLAIM_WITHDRAWALS = new Set([
  "entailment_vote_unapplied",
  "entailment_objection_unapplied",
  "entailment_hold_released",
  "figure_kind_released",
  "image_vote_unapplied",
  "correction_unapplied",
  "spec_key_unmapped",
]);

/** The kinds the feed lists, given the ledger's withdrawal table. */
export function recordKinds(withdrawalOf: Readonly<Record<string, string | undefined>>): string[] {
  const withdrawals = Object.keys(withdrawalOf).filter((k) => !PER_CLAIM_WITHDRAWALS.has(k));
  return [...Object.keys(RECORD_TITLES), ...withdrawals];
}

const WITHDRAWAL_WORDS: Readonly<Record<string, string>> = {
  alias_auto_unapplied: "Alias approval withdrawn",
  alias_demotion_withdrawn: "Alias demotion taken back",
  relation_auto_unapplied: "Variant relation withdrawn",
  relation_demotion_withdrawn: "Returned variant relation put back",
  merge_auto_unapplied: "Merge withdrawn",
  split_auto_unapplied: "Split withdrawn",
  family_class_auto_unapplied: "Family class withdrawn",
  scope_auto_unapplied: "Scope withdrawn",
  flight_profile_auto_unapplied: "Flight profile withdrawn",
  entry_auto_restored: "Retired entry restored",
  origin_auto_unapplied: "Automatic origin withdrawn",
  source_discovery_withdrawn: "Discovered source withdrawn",
  relevance_hint_withdrawn: "Relevance hint withdrawn",
  model_route_unapplied: "Model route withdrawn",
  duplicate_distinct_withdrawn: "Two-systems mark withdrawn",
  verifier_path_released: "Verifier pass path released",
};

export function recordTitle(action: string): string {
  return (
    RECORD_TITLES[action] ??
    WITHDRAWAL_WORDS[action] ??
    action.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())
  );
}

/** Where a decision is read in the app: the system's page, or the ledger filtered to its kind. */
export function recordLink(e: NotableEvent): string {
  if (e.targetCollection === "drones" && e.targetId && e.targetId !== "catalogue") {
    const id = e.targetId.split("/")[0]!;
    if (id) return `/systems/${encodeURIComponent(id)}`;
  }
  return `/ledger?kind=${encodeURIComponent(e.action)}`;
}

/** One ledger event as a record item, or undefined when its kind is not told. */
export function recordItem(e: NotableEvent, kinds: ReadonlySet<string>): NotableItem | undefined {
  if (!kinds.has(e.action)) return undefined;
  return {
    id: `event:${e.id}`,
    key: `event:${e.id}`,
    class: "record",
    at: e.at,
    title: recordTitle(e.action),
    summary: clip(e.reason ?? "No reason was recorded."),
    link: recordLink(e),
    action: e.action,
  };
}

export function notableRecords(
  events: readonly NotableEvent[],
  withdrawalOf: Readonly<Record<string, string | undefined>>,
): NotableItem[] {
  const kinds = new Set(recordKinds(withdrawalOf));
  const out: NotableItem[] = [];
  for (const e of events) {
    const item = recordItem(e, kinds);
    if (item) out.push(item);
  }
  return out;
}

/** Newest first, capped; alerts and the record together. */
export function notableItems(
  input: NotableInput,
  withdrawalOf: Readonly<Record<string, string | undefined>>,
  limit = 100,
): NotableItem[] {
  return [...notableAlerts(input), ...notableRecords(input.events, withdrawalOf)]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, limit);
}

/** The title as a feed shows it: an alert is marked, a record is not. */
export function feedTitle(item: NotableItem): string {
  return item.class === "alert" ? `[ALERT] ${item.title}` : item.title;
}

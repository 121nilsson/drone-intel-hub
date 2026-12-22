import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type { TaskRunRow, TaskRunStatus, TaskTrigger } from "@/shared/contracts/task-run-repo";
import type { SecondReaderRun, VerifierControlRun } from "@/shared/contracts/verification";
import {
  AUTONOMY_SWITCHES,
  autonomySwitchEnabled,
  type AutonomySwitchName,
} from "@/shared/infra/autonomy/switches.server";
import { nextCronRun } from "@/shared/infra/cron";
import { serverServices } from "@/shared/infra/server-services.server";

export type { TaskRunStatus, TaskTrigger };

export interface TaskOutcome {
  status: "ok" | "skipped" | "alert";
  summary: string;
}

export interface TaskRun {
  trigger: TaskTrigger;
  startedAt: string;
  durationMs?: number;
  status: TaskRunStatus;
  summary?: string;
  error?: string;
}

export interface TaskStatus {
  name: string;
  label: string;
  every: string;
  does: string;
  nextRunAt?: string;
  /** The most recent run, whatever it did. */
  last?: TaskRun;
  /** The most recent run that did work (not skipped), for "last did something". */
  lastWorked?: TaskRun;
  /** Median duration of recent runs that did work. */
  typicalMs?: number;
  /** Durations of recent runs that did work, oldest first, for a sparkline. */
  recentMs: number[];
  /** Failed or interrupted runs among the last 20. */
  recentFailures: number;
  /** The autonomy switch this job names, and whether it is on now. Both absent without a switch. */
  switch?: string;
  switchOn?: boolean;
}

/** Rows older than this are dropped as new runs are recorded; the sync alone writes 144 a day. */
const KEEP_DAYS = 30;
/** Long syncs can take over an hour. Only silence counts towards the timeout. */
const HEARTBEAT_MS = 5 * 60_000;
const INTERRUPTED_AFTER_MS = 60 * 60_000;

/**
 * Run a background job and record how it went. Recording never decides the job's fate: without
 * a database, or when the log write fails, the job still runs and its result or error is passed
 * through unchanged.
 */
export async function recordTaskRun<T>(
  task: string,
  trigger: TaskTrigger,
  run: () => Promise<T>,
  outcome: (result: T) => TaskOutcome,
): Promise<T> {
  const id = await start(task, trigger);
  const started = Date.now();
  const timer = id === undefined ? undefined : keepAlive(id);
  try {
    const result = await run();
    const o = outcome(result);
    await finish(id, Date.now() - started, o.status, o.summary);
    return result;
  } catch (e) {
    await finish(id, Date.now() - started, "failed", undefined, (e as Error)?.message ?? String(e));
    throw e;
  } finally {
    clearInterval(timer);
  }
}

function keepAlive(id: number) {
  let pending = false;
  const timer = setInterval(async () => {
    if (pending) return;
    pending = true;
    try {
      await serverServices().taskRuns.heartbeat(id);
    } catch (e) {
      console.error("[task-runs] could not record heartbeat", e);
    } finally {
      pending = false;
    }
  }, HEARTBEAT_MS);
  timer.unref?.();
  return timer;
}

/** The usual outcome of a job that reports `{ ran, reason }`. */
export const ranOutcome = (r: { ran: boolean; reason: string }): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.reason,
});

/**
 * The source sync: a run that found collection stalled (every source paused, none answering for
 * hours) is an alert with the reason first, never "ok" for having polled nothing.
 */
export const syncOutcome = (r: { ran: boolean; reason: string; alert?: string }): TaskOutcome =>
  r.ran && r.alert ? { status: "alert", summary: `${r.alert}. ${r.reason}` } : ranOutcome(r);

/**
 * A probe run is ok when it graded posts; wrong checks are the measurement, shown on the Autonomy
 * page, not a fault of the job. Every probe throwing is.
 */
export const probeOutcome = (r: {
  ran: boolean;
  reason: string;
  probed: number;
  checks: number;
  wrong: number;
  missed: number;
  failed: number;
}): TaskOutcome => ({
  status: !r.ran ? "skipped" : r.failed && !r.probed ? "alert" : "ok",
  summary: r.ran
    ? `${r.probed} posts, ${r.checks} checks: ${r.wrong} wrong, ${r.missed} missed${r.failed ? `, ${r.failed} failed` : ""}; ${r.reason}`
    : r.reason,
});

export const challengerOutcome = (r: {
  ran: boolean;
  reason: string;
  posts: number;
  claims: number;
  contradicted: number;
  controls: number;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.posts} posts, ${r.claims} claims challenged (${r.contradicted} contradicted), ${r.controls} controls; ${r.reason}`
    : r.reason,
});

/** A heartbeat not sent because the server is unhealthy is something a person should look at. */
export const heartbeatOutcome = (r: { pinged: boolean; reason: string }): TaskOutcome => ({
  status: r.pinged ? "ok" : "alert",
  summary: r.reason,
});

export const reviewOutcome = (r: {
  ran: boolean;
  reason: string;
  posts: number;
  aliases: number;
  relations: number;
  tokens: { input: number; output: number };
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.reason}: ${r.posts} report(s), ${r.aliases} alias candidate(s), ${r.relations} relation(s); ${r.tokens.input} in / ${r.tokens.output} out tokens`
    : r.reason,
});

export const specKeyReviewOutcome = (r: {
  ran: boolean;
  reason: string;
  asked: number;
  mapped: string[];
  folded: string[];
  rejected: number;
  tokens: { input: number; output: number };
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.reason}: asked ${r.asked} key(s), ${r.mapped.length} mapped, ${r.folded.length} folded in, ${r.rejected} failed the data gate; ${r.tokens.input} in / ${r.tokens.output} out tokens`
    : r.reason,
});

export const aliasesOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  revoked: string[];
  requeued: number;
  setAside?: string[];
  returned?: string[];
  demoted?: string[];
  demotionsWithdrawn?: string[];
  independence?: string;
  relations?: {
    ran: boolean;
    reason: string;
    checked: number;
    applied: string[];
    revoked: string[];
    independence?: string;
  };
  specKeys?: { ran: boolean; reason: string; mapped: string[]; revoked: string[] };
}): TaskOutcome => {
  const rel = r.relations;
  const keys = r.specKeys?.ran
    ? `; spec keys: ${r.specKeys.mapped.length} mapped, ${r.specKeys.revoked.length} withdrawn`
    : "";
  const relations = rel?.ran
    ? `; relations: ${rel.checked} checked, ${rel.applied.length} approved, ${rel.revoked.length} withdrawn${rel.independence ? ` (${rel.independence})` : ""}`
    : rel
      ? `; relations skipped: ${rel.reason}`
      : "";
  // Said only when it happened: most runs demote nothing.
  const demoted =
    (r.demoted?.length ? `, ${r.demoted.length} stored alias(es) returned to candidate` : "") +
    (r.demotionsWithdrawn?.length ? `, ${r.demotionsWithdrawn.length} demotion(s) taken back` : "");
  return {
    status: r.ran || rel?.ran ? "ok" : "skipped",
    summary: r.ran
      ? `${r.checked} checked, ${r.applied.length} approved, ${r.revoked.length} withdrawn, ${r.setAside?.length ?? 0} set aside, ${r.returned?.length ?? 0} returned${demoted}, ${r.requeued} post(s) re-read (${r.reason})${relations}${keys}${r.independence ? `; ${r.independence}` : ""}`
      : `${r.reason}${relations}${keys}`,
  };
};

export const mergesOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  requeued: number;
  independence?: string;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} checked, ${r.applied.length} merged, ${r.withdrawn.length} withdrawn, ${r.requeued} post(s) re-read (${r.reason})${r.independence ? `; ${r.independence}` : ""}`
    : r.reason,
});

export const splitsOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  undone: string[];
  requeued: number;
  independence?: string;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} checked, ${r.applied.length} split, ${r.withdrawn.length} withdrawn, ${r.undone.length} merged back by an analyst, ${r.requeued} post(s) re-read (${r.reason})${r.independence ? `; ${r.independence}` : ""}`
    : `${r.reason}${r.undone.length ? ` (${r.undone.length} merged back by an analyst recorded)` : ""}`,
});

export const discoveryOutcome = (r: {
  ran: boolean;
  reason: string;
  added: string[];
  withdrawn: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.added.length} source(s) added, ${r.withdrawn.length} withdrawn (${r.reason})`
    : r.reason,
});

export const gapsOutcome = (r: {
  ran: boolean;
  reason: string;
  searched: number;
  stored: number;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.searched} search(es), ${r.stored} post(s) stored for analysis (${r.reason})`
    : `skipped: ${r.reason}`,
});

export const briefsOutcome = (r: {
  ran: boolean;
  reason: string;
  due: number;
  written: string[];
  dropped: number;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.written.length} brief(s) written of ${r.due} due, ${r.dropped} dropped (${r.reason})`
    : r.reason,
});

export const mediaSweepOutcome = (r: {
  ran: boolean;
  reason: string;
  removed: number;
  bytes: number;
  unrecorded: number;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.removed} image(s) deleted (${r.bytes} bytes), ${r.unrecorded} unrecorded (${r.reason})`
    : r.reason,
});

export const imageReviewOutcome = (r: {
  ran: boolean;
  reason: string;
  reviewed: number;
  kept: number;
  withdrawn: number;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.reviewed} image(s) reviewed, ${r.kept} kept, ${r.withdrawn} struck (${r.reason})`
    : r.reason,
});

export const imageReadingOutcome = (r: {
  ran: boolean;
  reason: string;
  read: number;
  failed: number;
  textAdded: number;
  requeued: number;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.read} image(s) read, ${r.failed} failed, text added to ${r.textAdded} post(s), ${r.requeued} sent back for analysis (${r.reason})`
    : r.reason,
});

export const familiesOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  independence?: string;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} checked, ${r.applied.length} classed a family, ${r.withdrawn.length} withdrawn (${r.reason})${r.independence ? `; ${r.independence}` : ""}`
    : r.reason,
});

export const retireOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} checked, ${r.applied.length} retired, ${r.withdrawn.length} restored (${r.reason})`
    : r.reason,
});

export const scopeOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  independence?: string;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} looked at, ${r.applied.length} scoped, ${r.withdrawn.length} withdrawn (${r.reason})${r.independence ? `; ${r.independence}` : ""}`
    : r.reason,
});

export const flightProfileOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  independence?: string;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} looked at, ${r.applied.length} set ballistic, ${r.withdrawn.length} withdrawn (${r.reason})${r.independence ? `; ${r.independence}` : ""}`
    : r.reason,
});

export const taxonomyOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  mapped: string[];
  withdrawn: string[];
  settled: string[];
  setAside: string[];
  independence?: string;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} looked at, ${r.mapped.length} mapped, ${r.withdrawn.length} withdrawn, ${r.settled.length} settled by the lexicon, ${r.setAside.length} set aside (${r.reason})${r.independence ? `; ${r.independence}` : ""}`
    : r.reason,
});

export const relevanceOutcome = (r: {
  ran: boolean;
  reason: string;
  sampled: number;
  recovered: number;
  controls: number;
  controlsSaidNo: number;
  learned: string[];
  withdrawn: string[];
  tokens: { input: number; output: number };
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.sampled} dropped post(s) read, ${r.recovered} sent back, ${r.controlsSaidNo} of ${r.controls} control(s) wrongly said no; ${r.learned.length} term(s) learned, ${r.withdrawn.length} withdrawn (${r.reason}); ${r.tokens.input} in / ${r.tokens.output} out tokens`
    : r.reason,
});

export const juryOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  controls: number;
  withdrawn: string[];
  standing: Record<string, { decided: number; errors: number; bound: number; votes: boolean }>;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} decision(s) read, ${r.controls} control(s), ${r.withdrawn.length} withdrawn; ` +
      Object.entries(r.standing)
        .map(
          ([k, s]) =>
            `${k}: ${s.errors}/${s.decided} control errors, bound ${(s.bound * 100).toFixed(0)} %${s.votes ? ", votes" : ""}`,
        )
        .join("; ") +
      ` (${r.reason})`
    : r.reason,
});

export const duplicateJuryOutcome = (r: {
  ran: boolean;
  reason: string;
  controls: number;
  read: number;
  merged: string[];
  marked: string[];
  variants: number;
  rested: number;
  noReports: number;
  withdrawn: string[];
  standing: Record<string, { decided: number; errors: number; bound: number; votes: boolean }>;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.read} pair(s) read, ${r.merged.length} merged, ${r.marked.length} marked as two systems, ${r.variants} variant(s), ${r.rested} left, ${r.noReports} without reports; ${r.withdrawn.length} mark(s) withdrawn; ${r.controls} control(s); ` +
      Object.entries(r.standing)
        .map(
          ([k, s]) =>
            `${k}: ${s.errors}/${s.decided} control errors${s.votes ? ", votes" : ", no vote yet"}`,
        )
        .join("; ") +
      ` (${r.reason})`
    : r.reason,
});

export const routesOutcome = (r: {
  ran: boolean;
  reason: string;
  applied: string[];
  withdrawn: string[];
  held: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.applied.length} route(s) chosen, ${r.withdrawn.length} withdrawn, ${r.held.length} held (${r.reason})`
    : r.reason,
});

export const hintsOutcome = (r: {
  ran: boolean;
  reason: string;
  started: string[];
  applied: string[];
  withdrawn: string[];
  held: string[];
  setAside: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.started.length} trial(s) started, ${r.applied.length} hint(s) applied, ${r.withdrawn.length} withdrawn, ${r.held.length} held, ${r.setAside.length} trial(s) ended without a verdict (${r.reason})`
    : r.reason,
});

export const invariantsOutcome = (r: {
  ran: boolean;
  reason: string;
  violations: Record<string, number>;
  withdrawn: string[];
  reportOnly: number;
  paused: string[];
}): TaskOutcome => {
  if (!r.ran) return { status: "skipped", summary: r.reason };
  const findings = Object.entries(r.violations)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${count} ${kind}`);
  const breaker = r.paused.length
    ? `Reversal rate paused ${r.paused.join(", ")}.`
    : "No categories paused.";
  return {
    status: r.paused.length ? "alert" : "ok",
    summary: [
      findings.length ? `Invariants found ${findings.join(", ")}.` : "No invariant violations.",
      `${r.reportOnly} report-only. ${r.withdrawn.length} decisions withdrawn in total.`,
      breaker,
    ].join(" "),
  };
};

/** A health check that found a regression ran fine, and still needs a person. */
export const healthOutcome = (r: {
  ran: boolean;
  reason: string;
  regression: boolean;
  details: string[];
}): TaskOutcome =>
  r.regression
    ? { status: "alert", summary: `Regression: ${r.details.join("; ")}` }
    : { status: r.ran ? "ok" : "skipped", summary: r.details.join("; ") || r.reason };

/** A reference that could not be used is an alert: nothing was stored, and the cause is named. */
export const recallOutcome = (r: {
  ran: boolean;
  reason: string;
  stored: boolean;
  failure?: string;
  report?: {
    referenceCount: number;
    overall: { recall: { num: number; den: number }; seen: { num: number; den: number } };
  };
}): TaskOutcome => {
  if (r.failure) return { status: "alert", summary: `${r.failure}; nothing stored` };
  if (!r.ran || !r.report) return { status: "skipped", summary: r.reason };
  const { recall, seen } = r.report.overall;
  return {
    status: "ok",
    summary: `recall ${recall.num}/${recall.den}, seen ${seen.num}/${seen.den}`,
  };
};

/** A failed send is an alert on the job's own row: the operator is not being told what they should be. */
export const notifyOutcome = (r: {
  ran: boolean;
  reason: string;
  failed: string[];
}): TaskOutcome => ({
  status: !r.ran ? "skipped" : r.failed.length ? "alert" : "ok",
  summary: r.reason,
});

export const shadowOutcome = (r: {
  ran: boolean;
  reason: string;
  rules: number;
  evaluated: number;
  promoted: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.rules} rule(s) on ${r.evaluated} new report(s), activated ${r.promoted.join(", ") || "none"}`
    : r.reason,
});

/** The second reader: how much it read, what it said, and what it spent. */
export const entailmentOutcome = (r: SecondReaderRun): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.posts} post(s), ${r.claims} claim(s): ${r.supported} supported, ${r.unsupported} unsupported, ${r.uncertain} uncertain; ${r.deferred} post(s) deferred (${r.reason}); ${r.tokens.input} in / ${r.tokens.output} out tokens`
    : r.reason,
});

/**
 * The verifier controls: what was asked by kind, and how many answers were wrong. A "supported" is
 * right on a true claim, so the errors are counted by kind and not read off the verdicts.
 */
export const controlsOutcome = (r: VerifierControlRun): TaskOutcome => ({
  status: r.ran && r.asked > 0 ? "ok" : "skipped",
  summary:
    r.ran && r.asked > 0
      ? `${r.asked} control(s): ${r.byKind.altered} altered, ${r.byKind.true} true, ${r.byKind.wrong_system} wrong system; ${r.falseSupports} false support(s), ${r.falseObjections} false objection(s); answers: ${r.supported} supported, ${r.unsupported} unsupported, ${r.uncertain} uncertain; ${r.tokens.input} in / ${r.tokens.output} out tokens (${r.reason})`
      : r.reason,
});

/** Supervision and mining run as one job; a tripped breaker is what a person must see first. */
export const rulesOutcome = (r: {
  supervise: {
    ran: boolean;
    reason: string;
    breaker: { tripped: boolean; reasons: string[] };
    quarantined: string[];
  };
  mine: {
    ran: boolean;
    reason: string;
    proposed: number;
    passed: number;
    sandboxed: number;
    waiting?: number;
  };
  probation?: string[];
  /** The git corpus import the job starts with; `error` when it failed. */
  corpus?: { imported: number; updated: number; removed: string[] } | { error: string };
}): TaskOutcome => {
  const { supervise: s, mine: m, corpus: c } = r;
  const failed = c && "error" in c;
  const taken = !c
    ? ""
    : "error" in c
      ? `git corpus import failed: ${c.error} · `
      : c.imported || c.updated || c.removed.length
        ? `git corpus: ${c.imported} new, ${c.updated} corrected, ${c.removed.length} gone from git · `
        : "";
  const probed = r.probation?.length ? `, ${r.probation.length} on probation` : "";
  const sup = s.breaker.tripped
    ? `breaker TRIPPED (${s.breaker.reasons.join("; ")})`
    : s.ran
      ? `supervision ok, ${s.quarantined.length} quarantined${probed}`
      : `supervision skipped: ${s.reason}`;
  const mined = m.ran
    ? `${m.proposed} proposed, ${m.passed}/${m.sandboxed} passed sandbox${m.waiting ? `, ${m.waiting} waiting for it` : ""}`
    : `mining skipped: ${m.reason}`;
  return {
    status:
      failed || s.breaker.tripped || s.quarantined.length
        ? "alert"
        : s.ran || m.ran
          ? "ok"
          : "skipped",
    summary: `${taken}${sup} · ${mined}`,
  };
};

async function start(task: string, trigger: TaskTrigger): Promise<number | undefined> {
  try {
    await serverServices().taskRuns.maintain(KEEP_DAYS, INTERRUPTED_AFTER_MS);
  } catch (e) {
    console.error("[task-runs] could not maintain run history", e);
  }
  try {
    return await serverServices().taskRuns.begin(task, trigger);
  } catch (e) {
    console.error(`[task-runs] could not record start of ${task}`, e);
    return undefined;
  }
}

async function finish(
  id: number | undefined,
  durationMs: number,
  status: TaskRunStatus,
  summary?: string,
  error?: string,
) {
  if (id === undefined) return;
  try {
    await serverServices().taskRuns.finish(id, {
      durationMs,
      status,
      summary: summary?.slice(0, 500) ?? null,
      error: error?.slice(0, 2000) ?? null,
    });
  } catch (e) {
    console.error("[task-runs] could not record finish", e);
  }
}

function toRun(r: TaskRunRow, now: number): TaskRun {
  const lastSeen = (r.heartbeatAt ?? r.startedAt).getTime();
  const status =
    r.status === "running" && now - lastSeen > INTERRUPTED_AFTER_MS ? "interrupted" : r.status;
  return {
    trigger: r.trigger,
    startedAt: r.startedAt.toISOString(),
    status,
    ...(r.durationMs !== null ? { durationMs: r.durationMs } : {}),
    ...(r.summary ? { summary: r.summary } : {}),
    ...(r.error ? { error: r.error } : {}),
  };
}

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Status of every scheduled job; recorded history is empty without a database. */
export async function listTaskStatus(now = new Date()): Promise<TaskStatus[]> {
  let rows: TaskRunRow[] = [];
  try {
    rows = await serverServices().taskRuns.recent();
  } catch (e) {
    console.error("[task-runs] could not read status", e);
  }
  const t = now.getTime();
  return SCHEDULED_TASKS.map((task) => {
    const runs = rows.filter((r) => r.task === task.name).map((r) => toRun(r, t));
    const worked = runs.filter((r) => r.status !== "skipped" && r.status !== "running");
    const durations = worked
      .filter((r) => r.durationMs !== undefined && r.status !== "interrupted")
      .map((r) => r.durationMs!);
    const next = nextCronRun(task.cron, now);
    const typicalMs = median(durations);
    return {
      name: task.name,
      label: task.label,
      every: task.every,
      does: task.does,
      ...(next ? { nextRunAt: next.toISOString() } : {}),
      ...(runs[0] ? { last: runs[0] } : {}),
      ...(worked[0] ? { lastWorked: worked[0] } : {}),
      ...(typicalMs !== undefined ? { typicalMs } : {}),
      recentMs: durations.slice(0, 20).reverse(),
      recentFailures: runs
        .slice(0, 20)
        .filter((r) => r.status === "failed" || r.status === "interrupted").length,
      ...(task.switch && task.switch in AUTONOMY_SWITCHES
        ? {
            switch: task.switch,
            switchOn: autonomySwitchEnabled(task.switch as AutonomySwitchName),
          }
        : {}),
    };
  });
}

/**
 * When each job last started, whatever came of it (a skip or a failure still started). Empty
 * without a database. Jobs with no recorded run are absent.
 */
export async function lastTaskStarts(): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  const rows = await serverServices().taskRuns.recent();
  for (const r of rows) {
    const seen = out.get(r.task);
    if (!seen || r.startedAt > seen) out.set(r.task, r.startedAt);
  }
  return out;
}

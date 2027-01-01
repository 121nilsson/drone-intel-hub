/** How collection, media and upkeep jobs' runs are summarised. */

import { nothingDone, workOutcome, type TaskOutcome } from "./task-run-record.server";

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

/** The radar: a night whose result could not be computed is an alert, though its rows were kept. */
export const radarOutcome = syncOutcome;

/** The Wikidata loop: a run Wikidata cut short is an alert whatever it got to (it was always ok). */
export const externalOutcome = (r: {
  ran: boolean;
  reason: string;
  /** Items read: a night whose searches ran and whose reads all failed did nothing. */
  items: number;
  cutShort?: boolean;
}): TaskOutcome => {
  const outcome = workOutcome({ ...r, nightly: true }, r.items, r.reason);
  return r.cutShort && outcome.status === "ok" ? { ...outcome, status: "alert" } : outcome;
};

/** A heartbeat not sent because the server is unhealthy is something a person should look at. */
export const heartbeatOutcome = (r: { pinged: boolean; reason: string }): TaskOutcome => ({
  status: r.pinged ? "ok" : "alert",
  summary: r.pinged ? r.reason : nothingDone(r.reason),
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
  cutShort?: boolean;
}): TaskOutcome =>
  workOutcome(
    r,
    r.searched,
    `${r.searched} search(es), ${r.stored} post(s) stored for analysis (${r.reason})`,
  );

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
  cutShort?: boolean;
}): TaskOutcome =>
  workOutcome(
    { ...r, nightly: true },
    r.reviewed,
    `${r.reviewed} image(s) reviewed, ${r.kept} kept, ${r.withdrawn} struck (${r.reason})`,
  );

export const imageCopiesOutcome = (r: { ran: boolean; reason: string }): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.reason,
});

export const peopleFilterOutcome = (r: {
  ran: boolean;
  reason: string;
  pictures: number;
  stopped: boolean;
  cutShort?: boolean;
}): TaskOutcome =>
  r.stopped ? { status: "alert", summary: r.reason } : workOutcome(r, r.pictures, r.reason);

export const junkFilterOutcome = (r: {
  ran: boolean;
  reason: string;
  seen: number;
  stopped: boolean;
  cutShort?: boolean;
}): TaskOutcome =>
  r.stopped ? { status: "alert", summary: r.reason } : workOutcome(r, r.seen, r.reason);

export const peopleFilterTrainingOutcome = (r: { ran: boolean; reason: string }): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.reason,
});

export const imageReadingOutcome = (r: {
  ran: boolean;
  reason: string;
  read: number;
  failed: number;
  textAdded: number;
  requeued: number;
  cutShort?: boolean;
}): TaskOutcome =>
  workOutcome(
    r,
    r.read,
    `${r.read} image(s) read, ${r.failed} failed, text added to ${r.textAdded} post(s), ${r.requeued} sent back for analysis (${r.reason})`,
  );

export const incidentReadingOutcome = (r: {
  ran: boolean;
  reason: string;
  read: number;
  backfilled: number;
  unreadable: number;
  incidents: number;
  withdrawn: number;
  cutShort?: boolean;
}): TaskOutcome =>
  workOutcome(
    r,
    r.read + r.backfilled,
    `${r.read} new post(s) read, ${r.backfilled} from the archive, ${r.incidents} incident(s) found, ${r.unreadable} unreadable repl(ies), ${r.withdrawn} reading(s) withdrawn (${r.reason})`,
  );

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
  cutShort?: boolean;
}): TaskOutcome =>
  workOutcome(
    r,
    r.sampled + r.controls,
    `${r.sampled} dropped post(s) read, ${r.recovered} sent back, ${r.controlsSaidNo} of ${r.controls} control(s) wrongly said no; ${r.learned.length} term(s) learned, ${r.withdrawn.length} withdrawn (${r.reason}); ${r.tokens.input} in / ${r.tokens.output} out tokens`,
  );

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
  if (r.failure) return { status: "alert", summary: nothingDone(r.failure) };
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
  alertsSent: number;
  digestSent: boolean;
}): TaskOutcome => ({
  status: !r.ran ? "skipped" : r.failed.length ? "alert" : "ok",
  summary: r.failed.length && !r.alertsSent && !r.digestSent ? nothingDone(r.reason) : r.reason,
});

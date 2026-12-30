/** How the catalogue loops' runs are summarised: names, identity, classing and briefs. */

import type { TaskOutcome } from "./task-run-record.server";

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

export const briefingSummaryOutcome = (r: {
  ran: boolean;
  reason: string;
  chars: number;
  attempts: number;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `summary of ${r.chars} characters written${r.attempts > 1 ? ` on attempt ${r.attempts}` : ""}`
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

export const makerQuotesOutcome = (r: {
  ran: boolean;
  reason: string;
  read: number;
  added: string[];
  withdrawn: string[];
  waiting: number;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.read} links read for, ${r.added.length} given a quote, ${r.withdrawn.length} taken back, ${r.waiting} waiting (${r.reason})`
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

export const entryKindOutcome = (r: {
  ran: boolean;
  reason: string;
  controls: number;
  read: number;
  scoped: string[];
  retired: string[];
  kept: number;
  rested: number;
  noReports: number;
  withdrawn: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.read} read, ${r.scoped.length} scoped, ${r.retired.length} retired, ${r.kept} kept as they were, ${r.rested} left open, ${r.noReports} without reports; ${r.controls} known name(s) asked; ${r.withdrawn.length} withdrawn (${r.reason})`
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

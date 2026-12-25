import { catalogueView } from "@/entities/drone/identity-group";
import {
  DUPLICATE_JURY_ACTOR,
  DUPLICATE_JURY_EXAMINE,
  DUPLICATE_JURY_PAIRS_PER_RUN,
  duplicatePairKey,
  duplicateReadOf,
  duplicateVerdict,
  checkDistinctMark,
  MAX_DUPLICATE_READS,
  pairEntries,
  pairPosts,
  pairsOldestFirst,
  readIsFresh,
  reportsSignature,
  type DuplicateVerdict,
  type PairPost,
} from "@/entities/drone/duplicate-jury";
import { duplicateStanding } from "@/entities/drone/duplicate-standing";
import {
  controlError,
  juryControls,
  JURY_MIN_CONTROLS,
  modelFamily,
  readerStanding,
  sideOf,
  type JuryReading,
  type ReaderStanding,
} from "@/entities/drone/identity-jury";
import { chooseKeeper, mergeGate } from "@/entities/drone/merge-gate";
import { mentionsName } from "@/entities/drone/name-key";
import type { Drone, DuplicateJuryRead } from "@/entities/drone/types";
import type { LedgerJson } from "@/shared/contracts/verification";
import { DocumentConflictError } from "@/shared/contracts/store";
import { runCatalogAction } from "@/shared/infra/autonomy/catalog-actions.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import {
  applyAutoMerge,
  MAX_APPLY_PER_RUN,
  MAX_CAUTIONED_PER_RUN,
  readPairSupport,
} from "@/shared/infra/identity/merge-promotion.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { DISTINCT_AUTO_CATEGORY, distinctTarget } from "./distinct-events.server";
import { askReaders, juryReaders, readControlTallies, readerKey } from "./jury.server";
import { decisionWithdrawal } from "./withdraw-decision.server";

/**
 * The duplicate jury: possible-duplicate pairs the deterministic gate cannot decide
 * (`duplicateStanding` "undecided") are read blind by the AI brake's two readers
 * (entities/drone/duplicate-jury.ts says what counts as agreement). With what an entry is
 * (entry-kind.server.ts) it is one of two places where a model's reading lets a loop act, and only
 * because:
 * - a reader counts only while its control error is within the brake's budget (the same controls,
 *   the same minimum): until both have earned a vote the run asks controls and decides nothing;
 * - both must agree and each quote a report they were shown;
 * - a merge goes through the merge gate and every hard block still refuses, is written by the merge
 *   loop's own function (journal, inverse, `mergeAuto` marker with the readers' quotes, ledger
 *   event), is at most one a run, and shares the merge loop's earned-trust cap;
 * - a "different systems" mark is written through the journal with its inverse, is capped with its
 *   own earned trust, and is withdrawn when an analyst merges the pair, when the gate gains a strong
 *   reason, and by the invariants and the AI brake;
 * - an analyst's merge, unmerge, `distinctFrom` or rejection is never overwritten.
 */

/** Marks written in one run, at most (the loop's earned-trust cap lowers it). */
export const MAX_DISTINCT_PER_RUN = 5;
/** Marks whose reports are read in one run, to see whether the gate has a strong reason now. */
export const MAX_MARK_READS = 10;
/** Controls asked in one run while a reader has not earned a vote. */
export const DUPLICATE_CONTROLS_PER_RUN = 20;
const CONTROL_POSTS = 2;
const POSTS_PER_NAME = 50;

export interface DuplicateJuryReport {
  ran: boolean;
  reason: string;
  readers: string[];
  controls: number;
  /** Pairs the readers were asked about. */
  read: number;
  merged: string[];
  marked: string[];
  /** Pairs both readers called a variant of one another: counted, nothing written. */
  variants: number;
  rested: number;
  /** Pairs with no report mentioning either entry. */
  noReports: number;
  /** "Two systems" marks taken back by this run's own check. */
  withdrawn: string[];
  standing: Record<string, ReaderStanding>;
}

const skipped = (reason: string): DuplicateJuryReport => ({
  ran: false,
  reason,
  readers: [],
  controls: 0,
  read: 0,
  merged: [],
  marked: [],
  variants: 0,
  rested: 0,
  noReports: 0,
  withdrawn: [],
  standing: {},
});

type Post = PairPost & { injection: boolean };

/** Reports naming `name`, minus any flagged as carrying instructions (and not cleared). */
async function postsNaming(name: string): Promise<Post[]> {
  const found = await serverServices().verification.postsMentioning(name, POSTS_PER_NAME);
  return found.map((r) => ({
    id: r.id,
    text: r.text,
    injection: !!r.injectionSuspect && !r.injectionCleared,
  }));
}

export async function runDuplicateJury(
  opts: { now?: Date; maxPairs?: number } = {},
): Promise<DuplicateJuryReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_duplicate_jury")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const day = at.slice(0, 10);

  const documents = await services.backend.documents();
  const rows = new Map<string, { doc: Drone; rev: number }>();
  const reload = async () => {
    rows.clear();
    for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  };
  await reload();
  const stored = () => [...rows.values()].map((r) => r.doc);
  const report: DuplicateJuryReport = { ...skipped("ok"), ran: true };

  // 1. Take back the marks that no longer hold. No model is asked, so it runs before the readers
  // are looked for.
  const withdrawer = decisionWithdrawal(documents, rows, at, DUPLICATE_JURY_ACTOR);
  const marked = new Map<string, [string, string]>();
  for (const d of stored())
    for (const m of d.distinctAuto ?? [])
      marked.set(duplicatePairKey(d.id, m.with), [d.id, m.with]);
  let markReads = 0;
  let independence: Awaited<ReturnType<typeof loadIndependence>> | undefined;
  for (const [, [x, y]] of marked) {
    const view = catalogueView(stored());
    let check = checkDistinctMark(view, stored(), x, y, at);
    if (!check.withdraw && check.needsReports && markReads < MAX_MARK_READS) {
      markReads++;
      const pair = pairEntries(view, stored(), x, y);
      if (pair) {
        independence ??= await loadIndependence(documents, now);
        const { keep, donor } = chooseKeeper(pair.a, pair.b);
        const support = await readPairSupport(independence.ctx, keep, donor, view);
        check = checkDistinctMark(view, stored(), x, y, at, support);
      }
    }
    if (
      check.withdraw &&
      (await withdrawer.withdraw({ kind: "distinct", droneId: x, claimId: y }, check.withdraw))
    )
      report.withdrawn.push(duplicatePairKey(x, y));
  }

  const readers = juryReaders();
  if (!readers) {
    report.reason = "needs two AI readers from different model families";
    return report;
  }
  report.readers = readers.map(readerKey);
  const readerKeys = report.readers;

  // 2. The controls the readers still need. Asked first, so this run's answers count toward its
  // own decisions; drawn under another salt than the AI brake's, so they are not the same ones.
  const { tallies, tally } = await readControlTallies(now);
  const standingOf = () =>
    Object.fromEntries(
      readerKeys.map((k) => [k, readerStanding(tallies.get(k) ?? { decided: 0, errors: 0 })]),
    ) as Record<string, ReaderStanding>;
  const thisRun: Record<string, { decided: number; errors: number }> = {};
  let stop = "";
  let unanswered = 0;
  let standing = standingOf();
  if (!readerKeys.every((k) => standing[k]!.votes)) {
    const deficit = Math.max(...readerKeys.map((k) => JURY_MIN_CONTROLS - standing[k]!.decided));
    const wanted = Math.min(DUPLICATE_CONTROLS_PER_RUN, Math.max(10, deficit));
    for (const control of juryControls(stored(), `${day}:duplicates`, wanted)) {
      const posts = await controlPosts(control.a.name, control.b.name);
      const answered = await askReaders(readers, control.a, control.b, posts);
      if ("stop" in answered) {
        stop = answered.stop;
        break;
      }
      report.controls++;
      for (const [key, reading] of answered.answers) {
        const error = controlError(control, reading);
        if (error === undefined) continue;
        tally(key, { decided: 1, errors: error ? 1 : 0 });
        const t = thisRun[key] ?? { decided: 0, errors: 0 };
        thisRun[key] = { decided: t.decided + 1, errors: t.errors + (error ? 1 : 0) };
      }
    }
    standing = standingOf();
  }
  report.standing = standing;
  const voters = readerKeys.filter((k) => standing[k]!.votes);

  const outcomes: Record<string, string> = {};
  if (voters.length < 2) {
    report.reason =
      stop ||
      "measuring only: a reader has not yet earned a vote on the controls, so nothing was decided";
  } else if (!stop) {
    await decidePairs();
    report.reason = stop || (unanswered ? `no reader answered about ${unanswered} pair(s)` : "ok");
  } else report.reason = stop;

  await recordAutonomyEvent({
    action: "identity_jury_run",
    actor: DUPLICATE_JURY_ACTOR,
    actorKind: "system",
    targetCollection: "drones",
    targetId: "catalogue",
    verdict: report.merged.length + report.marked.length ? "acted" : "kept",
    after: {
      readers: report.readers,
      checked: [],
      controls: thisRun,
      standing,
      pairs: outcomes,
    } as unknown as LedgerJson,
    reason: `duplicate jury: ${report.read} pair(s) read, ${report.merged.length} merged, ${report.marked.length} marked as two systems, ${report.variants} variant(s), ${report.rested} left; ${report.controls} control(s); ${report.reason}`,
    reversible: false,
  });
  return report;

  /** The reports a control is read against: those naming both sides, else those naming one. */
  async function controlPosts(a: string, b: string) {
    const found = (await postsNaming(b)).filter((p) => !p.injection);
    const both = found.filter((p) => mentionsName(p.text, a));
    return (both.length ? both : found).slice(0, CONTROL_POSTS);
  }

  async function decidePairs() {
    const view = catalogueView(stored());
    const candidates = pairsOldestFirst(duplicateStanding(view, stored(), { now: now.getTime() }));
    const limit = opts.maxPairs ?? DUPLICATE_JURY_PAIRS_PER_RUN;
    const picked: { keep: Drone; donor: Drone; posts: PairPost[]; signature: string }[] = [];
    let examined = 0;
    for (const p of candidates) {
      if (picked.length >= limit || examined >= DUPLICATE_JURY_EXAMINE) break;
      examined++;
      const { keep, donor } = chooseKeeper(p.a, p.b);
      const seen = new Map<string, Post>();
      for (const name of [keep.name, donor.name])
        for (const post of await postsNaming(name)) seen.set(post.id, post);
      const usable = [...seen.values()].filter((x) => !x.injection);
      const signature = reportsSignature(usable.map((x) => x.id));
      if (readIsFresh(duplicateReadOf(p.a, p.b), signature, now.getTime())) continue;
      const posts = pairPosts(keep, donor, usable);
      if (!posts.length) {
        report.noReports++;
        await noteRead(keep, donor, { signature, answers: {}, outcome: "no_reports" });
        continue;
      }
      picked.push({ keep, donor, posts, signature });
    }

    let mergeCap: number | undefined;
    let distinctCap: number | undefined;
    for (const pair of picked) {
      const asked = await askReaders(readers!, sideOf(pair.keep), sideOf(pair.donor), pair.posts);
      if ("stop" in asked) {
        stop = asked.stop;
        break;
      }
      // A pair no reader answered about is noted all the same: `readIsFresh` lets it be asked the
      // next day, behind the pairs never read, so one that never gets an answer holds up no other.
      if (asked.answers.size) report.read++;
      else unanswered++;
      const verdict = duplicateVerdict(asked.answers, voters, pair.posts, pair.keep, pair.donor);
      const key = duplicatePairKey(pair.keep.id, pair.donor.id);
      let outcome: DuplicateJuryRead["outcome"] = "rested";
      if (verdict.action === "merge") {
        mergeCap ??= (
          await readLoopCap("identity:merges", ["merge_auto_applied"], MAX_APPLY_PER_RUN, now)
        ).cap;
        if (await tryMerge(pair.keep, pair.donor, verdict, mergeCap)) {
          report.merged.push(`${pair.donor.id}->${pair.keep.id}`);
          outcome = "merged";
        }
      } else if (verdict.action === "distinct") {
        distinctCap ??= (
          await readLoopCap(
            "identity:duplicate-jury",
            ["duplicate_marked_distinct"],
            MAX_DISTINCT_PER_RUN,
            now,
          )
        ).cap;
        if (await tryDistinct(pair.keep, pair.donor, verdict, distinctCap)) {
          report.marked.push(key);
          outcome = "marked_distinct";
        }
      } else if (verdict.action === "variant") {
        report.variants++;
        outcome = "variant";
      }
      if (outcome === "rested") report.rested++;
      outcomes[key] = outcome;
      await noteRead(pair.keep, pair.donor, {
        signature: pair.signature,
        answers: answerSummary(asked.answers),
        outcome,
      });
    }
  }

  /** Merge the pair through the merge gate and the merge loop's own writer; false when refused. */
  async function tryMerge(
    keep: Drone,
    donor: Drone,
    verdict: Extract<DuplicateVerdict, { action: "merge" }>,
    cap: number,
  ): Promise<boolean> {
    // At most one cautioned merge a run, and none while the merge loop's category is paused.
    if (cap < 1 || report.merged.length >= Math.min(cap, MAX_CAUTIONED_PER_RUN)) return false;
    await reload();
    const view = catalogueView(stored());
    const pair = pairEntries(view, stored(), keep.id, donor.id);
    if (!pair) return false;
    const chosen = chooseKeeper(pair.a, pair.b);
    const decision = mergeGate(chosen.keep, chosen.donor, {
      stored: stored(),
      now: now.getTime(),
      jury: { readers: verdict.readers, quotes: verdict.quotes },
    });
    if (!decision.pass) return false;
    const row = rows.get(chosen.donor.id);
    if (!row) return false;
    const result = await applyAutoMerge({
      keep: chosen.keep,
      donor: chosen.donor,
      decision,
      row,
      stored: stored(),
      at,
      actor: DUPLICATE_JURY_ACTOR,
      note: `decided by two readers (${verdict.readers.map(familyOf).join(" and ")}), each quoting a report, on the controls they answered; the merge gate found no block`,
    });
    return result.status === "applied";
  }

  /** Mark both entries as two systems, journaled with the inverse; false when refused. */
  async function tryDistinct(
    keep: Drone,
    donor: Drone,
    verdict: Extract<DuplicateVerdict, { action: "distinct" }>,
    cap: number,
  ): Promise<boolean> {
    if (report.marked.length >= cap) return false;
    await reload();
    const view = catalogueView(stored());
    // Still an open question as the catalogue stands now: an analyst's word, a relation or a merge
    // since the readers were asked turns the pair into something else, and then nothing is written.
    const open = duplicateStanding(view, stored(), { now: now.getTime() }).find(
      (p) =>
        duplicatePairKey(p.a.id, p.b.id) === duplicatePairKey(keep.id, donor.id) &&
        p.standing === "undecided",
    );
    if (!open) return false;
    const [rowA, rowB] = [rows.get(open.a.id), rows.get(open.b.id)];
    if (!rowA || !rowB) return false;
    const markFor = (other: string) => ({
      with: other,
      at,
      by: DUPLICATE_JURY_ACTOR,
      readers: verdict.readers,
      quotes: verdict.quotes,
    });
    const written = (row: { doc: Drone; rev: number }, other: string): Drone => ({
      ...row.doc,
      distinctAuto: [...(row.doc.distinctAuto ?? []), markFor(other)],
      updatedAt: at,
    });
    const result = await runCatalogAction({
      kind: "distinct_auto",
      actor: DUPLICATE_JURY_ACTOR,
      targets: [
        { collection: "drones", id: rowA.doc.id },
        { collection: "drones", id: rowB.doc.id },
      ],
      postconditions: { distinctAuto: [rowA.doc.id, rowB.doc.id] },
      forward: [
        {
          collection: "drones",
          id: rowA.doc.id,
          expectedRevision: rowA.rev,
          doc: written(rowA, rowB.doc.id),
        },
        {
          collection: "drones",
          id: rowB.doc.id,
          expectedRevision: rowB.rev,
          doc: written(rowB, rowA.doc.id),
        },
      ],
      inverse: [
        { collection: "drones", id: rowA.doc.id, expectedRevision: null, doc: rowA.doc },
        { collection: "drones", id: rowB.doc.id, expectedRevision: null, doc: rowB.doc },
      ],
      evidence: { readers: verdict.readers, quotes: verdict.quotes },
      ledger: {
        action: "duplicate_marked_distinct",
        actor: DUPLICATE_JURY_ACTOR,
        actorKind: "system",
        targetCollection: "drones",
        targetId: distinctTarget(rowA.doc.id, rowB.doc.id),
        category: DISTINCT_AUTO_CATEGORY,
        before: {},
        after: {
          with: [rowA.doc.id, rowB.doc.id],
          readers: verdict.readers,
          quotes: verdict.quotes,
        },
        reason: `${rowA.doc.name} and ${rowB.doc.name} are two systems: decided by two readers (${verdict.readers.map(familyOf).join(" and ")}), each quoting a report`,
        reversible: true,
      },
    });
    return result.status === "applied";
  }

  /** Remember what was read on the keeper's document (not a change to the entry). */
  async function noteRead(keep: Drone, donor: Drone, read: Omit<DuplicateJuryRead, "pair" | "at">) {
    await reload();
    const row = rows.get(keep.id);
    if (!row) return;
    const pair = duplicatePairKey(keep.id, donor.id);
    const kept = (row.doc.duplicateReads ?? []).filter((r) => r.pair !== pair);
    const duplicateReads = [{ pair, at, ...read }, ...kept].slice(0, MAX_DUPLICATE_READS);
    try {
      await documents.put("drones", { ...row.doc, duplicateReads }, row.rev);
    } catch (e) {
      if (!(e instanceof DocumentConflictError)) throw e;
    }
  }
}

const familyOf = (readerKeyed: string) => modelFamily(readerKeyed.split(":").slice(1).join(":"));

const answerSummary = (answers: Map<string, JuryReading>) =>
  Object.fromEntries(
    [...answers].map(([k, r]) => [k, `${r.answer}${r.quoted ? "" : " (no quote found)"}`]),
  );

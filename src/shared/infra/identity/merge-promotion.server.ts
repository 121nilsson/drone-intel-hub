import { aliasView } from "@/entities/drone/alias-claims";
import { aliasSupport, type SupportPost } from "@/entities/drone/alias-support";
import { catalogNames } from "@/entities/drone/catalog-names";
import { canonicalId, catalogueView } from "@/entities/drone/identity-group";
import {
  chooseKeeper,
  donorSearchAliases,
  MIN_NAME_SOURCES,
  mergeCandidates,
  mergeGate,
  needsSupport,
  pastMerge,
  type MergeDecision,
  type MergeSupport,
} from "@/entities/drone/merge-gate";
import { mergeRefileTargets } from "@/entities/drone/merge-refile";
import { tensionQueue, tensionScores } from "@/entities/drone/tension";
import { carriedHistory, withdrawal } from "@/entities/drone/reapply";
import type { IndependenceContext } from "@/entities/drone/verification-sources";
import type { Drone, MergeAutoDecision } from "@/entities/drone/types";
import { DocumentConflictError, type ServerDocumentStore } from "@/shared/contracts/store";
import {
  runCatalogAction,
  type CatalogActionResult,
} from "@/shared/infra/autonomy/catalog-actions.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { requeueForReanalysis } from "@/shared/infra/evaluation/rule-sandbox-replay.server";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The identity loop for merges: two entries become one as a redirect on the donor's document when
 * the catalogue or the reports show them to be one system (entities/drone/merge-gate.ts), and the
 * merge is taken back when its reason stops holding.
 *
 * Why it may run without an analyst:
 * - the decision is deterministic and reads the reports and the catalogue, never a model;
 * - it is reversible and says so: the redirect is written through the action journal with the
 *   donor's document as it was, `mergeAuto` keeps what it rested on, and every apply and
 *   withdrawal is a ledger event;
 * - the unmerge re-files: posts filed under the keeper since, whose quote names only the donor,
 *   are handed back for re-reading;
 * - it is bounded: the cap starts at 1 and grows with merges that survived a daily recheck, a
 *   cautioned merge is at most one a run, and a loop whose merges are being reversed pauses
 *   (autonomy/loop-cap.ts);
 * - the analyst outranks it: an analyst's merge is never rechecked, and undoing an automatic one
 *   rejects that pair for good.
 *
 * It writes the donor's stored document and nothing else: never a catalogue view.
 */

export const MAX_APPLY_PER_RUN = 10;
/** Pairs whose reports are read, or merges rechecked, in one run. */
export const MAX_CHECKS_PER_RUN = 30;
export const RECHECK_MS = 24 * 3_600_000;
export const POSTS_PER_PAIR = 300;
/** The donor's verified aliases whose reports are read for a pair its name does not settle. */
export const MAX_ALIAS_READS = 3;
/** Posts one undo may hand back for re-reading. */
export const MAX_REFILE_POSTS = 200;
/** How long a pair the gate refused after reading the reports is left alone. */
export const REFUSED_PAIR_MS = 24 * 3_600_000;
/** Refused pairs remembered per document. */
export const MAX_PAIR_CHECKS = 20;
export const MERGE_AUTO_CATEGORY = "merge:auto";
/** Cautioned merges applied in one run. */
export const MAX_CAUTIONED_PER_RUN = 1;

export interface MergePromotionReport {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  cautioned: number;
  withdrawn: string[];
  /** Posts handed back for re-reading after an undo. */
  requeued: number;
  /** What the independence counting knew this run (echo networks, or why it ran on attribution alone). */
  independence?: string;
}

const skipped = (reason: string): MergePromotionReport => ({
  ran: false,
  reason,
  checked: 0,
  applied: [],
  cautioned: 0,
  withdrawn: [],
  requeued: 0,
});

const olderThan = (at: string | undefined, now: number) => {
  const t = Date.parse(at ?? "");
  return Number.isNaN(t) || now - t >= RECHECK_MS;
};

const stripRedirect = (d: Drone): Drone => {
  const { mergedInto, mergedAt, mergedBy, mergeReason, ...rest } = d;
  void [mergedInto, mergedAt, mergedBy, mergeReason];
  return rest;
};

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

/**
 * The donor's document with the redirect cleared: `mergeAuto` stays, with `revokedAt` and the
 * reason, because the gate's "withdrawn" block needs its evidence count, and `mergeUndone` tells
 * `settleUndoneMerges` to hand the posts filed since back for reading. Shared by the loop's recheck
 * and the invariants' withdrawal.
 */
export function withdrawnMergeDoc(
  fresh: Drone,
  why: string,
  at: string,
  /** The strong-reason count read now, when the caller has it. */
  evidenceNow?: number,
): Drone | undefined {
  const marker = fresh.mergeAuto;
  const into = fresh.mergedInto;
  if (!marker || !into || fresh.mergedBy !== "auto" || marker.revokedAt || fresh.mergeReview)
    return undefined;
  return {
    ...stripRedirect(fresh),
    mergeAuto: {
      ...marker,
      ...withdrawal(marker, marker.evidenceCount, at, evidenceNow),
      revokedReason: why,
    },
    mergeUndone: {
      at,
      by: "auto",
      from: into,
      ...(fresh.mergedAt ? { mergedAt: fresh.mergedAt } : {}),
      mergedBy: "auto",
    },
    updatedAt: at,
  };
}

/** The ledger event for an automatic merge taken back. */
export function mergeUnappliedEvent(args: {
  donor: Drone;
  actor: string;
  reason: string;
  after?: Record<string, unknown>;
}): EventInput {
  return {
    action: "merge_auto_unapplied",
    actor: args.actor,
    actorKind: "system",
    targetCollection: "drones",
    targetId: args.donor.id,
    category: MERGE_AUTO_CATEGORY,
    before: { mergedInto: args.donor.mergedInto, mergeAuto: args.donor.mergeAuto },
    after: args.after ?? {},
    reason: args.reason,
    reversible: true,
  };
}

/**
 * Settle undone merges: re-file what reached the keeper because of the merge, write the ledger
 * event for an analyst's undo of an automatic one, and drop the marker. Returns the posts handed
 * back for reading. Reads and writes the stored documents at the revision it read.
 */
export async function settleUndoneMerges(documents: ServerDocumentStore): Promise<number> {
  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  const stored = () => [...rows.values()].map((r) => r.doc);
  let requeuedTotal = 0;
  for (const row of [...rows.values()]) {
    const undone = row.doc.mergeUndone;
    if (!undone) continue;
    const targets = mergeRefileTargets(stored(), row.doc.id, undone.from, undone.mergedAt);
    const ids = targets.dispatchIds.slice(0, MAX_REFILE_POSTS);
    const { requeued, failures } = ids.length
      ? await requeueForReanalysis(documents, ids)
      : { requeued: [], failures: [] };
    if (failures.length) continue;
    const { mergeUndone, ...cleared } = row.doc;
    void mergeUndone;
    try {
      const rev = await documents.put("drones", cleared as Drone, row.rev);
      rows.set(row.doc.id, { doc: cleared as Drone, rev });
    } catch (e) {
      if (e instanceof DocumentConflictError) continue;
      throw e;
    }
    requeuedTotal += requeued.length;
    if (undone.unrecorded)
      await recordAutonomyEvent({
        action: "merge_auto_unapplied",
        actor: "analyst",
        actorKind: "analyst",
        targetCollection: "drones",
        targetId: row.doc.id,
        category: MERGE_AUTO_CATEGORY,
        before: { mergedInto: undone.from, mergedAt: undone.mergedAt, mergedBy: undone.mergedBy },
        after: { mergeReview: row.doc.mergeReview, requeued: requeued.length },
        reason: `an analyst undid the automatic merge of ${row.doc.name} into ${undone.from}; the pair is not merged again`,
        reversible: true,
      });
  }
  return requeuedTotal;
}

/** What the reports carrying `name` say about it and the keeper's names. */
async function supportUnder(
  independenceCtx: IndependenceContext,
  name: string,
  keep: Drone,
  donor: Drone,
  view: readonly Drone[],
): Promise<MergeSupport> {
  const found = await serverServices().verification.postsMentioning(name, POSTS_PER_PAIR);
  const posts: SupportPost[] = found.map((r) => ({
    id: r.id,
    outlet: r.sourceName ?? "",
    text: r.text,
    ...(r.contentHash ? { contentHash: r.contentHash } : {}),
    ...(r.photos?.length ? { photos: r.photos } : {}),
    ...(r.publishedAt ? { publishedAt: r.publishedAt } : {}),
    ...(r.injectionSuspect ? { injectionFlagged: true } : {}),
    ...(r.injectionCleared ? { injectionCleared: true } : {}),
  }));
  const own = [...new Set([...catalogNames(keep), ...aliasView(keep)])].filter(
    (n) => n.toLowerCase() !== name.toLowerCase(),
  );
  const others = view.filter((d) => d.id !== keep.id && d.id !== donor.id);
  const s = aliasSupport(name, own, others, posts, independenceCtx);
  return {
    reports: s.reports,
    equivalenceSources: s.equivalenceSources,
    rivalSources: s.rivalSources,
    quotes: s.quotes,
    ...(name !== donor.name ? { name } : {}),
  };
}

/**
 * The reports under the donor's name, then, while they do not settle it, under its verified
 * aliases: reports often use a nickname or another spelling. `spend` is asked before each alias
 * read and says whether the caller's budget allows it. A rival on the donor's own name is kept
 * whatever an alias says, so the equivalence reason stays off when the name itself is tied to a
 * third system. Shared by the merge loop and the duplicate jury's check of its own marks.
 */
export async function readPairSupport(
  independenceCtx: IndependenceContext,
  keep: Drone,
  donor: Drone,
  view: readonly Drone[],
  spend: () => boolean = () => true,
): Promise<MergeSupport> {
  const main = await supportUnder(independenceCtx, donor.name, keep, donor, view);
  if (main.rivalSources > 0 || main.equivalenceSources >= MIN_NAME_SOURCES) return main;
  for (const alias of donorSearchAliases(keep, donor).slice(0, MAX_ALIAS_READS)) {
    if (!spend()) break;
    const s = await supportUnder(independenceCtx, alias, keep, donor, view);
    if (s.rivalSources === 0 && s.equivalenceSources >= MIN_NAME_SOURCES) return s;
  }
  return main;
}

/**
 * Write one automatic merge as a redirect on the donor's stored document, through the action
 * journal with its exact inverse, and record `merge_auto_applied`. The decision has already passed
 * the gate; this only builds the marker and writes. Shared by the merge loop and the duplicate
 * jury, so every automatic merge is marked, journaled and withdrawn the same way. `note` is
 * appended to the ledger reason (who decided, when it was not the deterministic gate alone).
 */
export async function applyAutoMerge(args: {
  keep: Drone;
  donor: Drone;
  decision: MergeDecision;
  row: { doc: Drone; rev: number };
  stored: readonly Drone[];
  at: string;
  actor: string;
  note?: string;
}): Promise<CatalogActionResult> {
  const { keep, donor, decision, row, stored, at, actor } = args;
  const marker: MergeAutoDecision = {
    at,
    into: keep.id,
    reasons: decision.reasons,
    evidence: {
      ...(decision.evidence.wikidata ? { wikidata: decision.evidence.wikidata } : {}),
      equivalenceSources: decision.evidence.equivalenceSources,
      rivalSources: decision.evidence.rivalSources,
      quotes: decision.evidence.quotes,
      ...(decision.evidence.storedAlias ? { storedAlias: decision.evidence.storedAlias } : {}),
      ...(decision.evidence.readUnder ? { readUnder: decision.evidence.readUnder } : {}),
      ...(decision.evidence.sameName ? { sameName: decision.evidence.sameName } : {}),
      ...(decision.evidence.jury ? { jury: decision.evidence.jury } : {}),
    },
    evidenceCount: decision.evidence.evidenceCount,
    cautions: decision.cautions,
    ...carriedHistory(pastMerge(keep, donor, stored), decision.evidence.evidenceCount),
  };
  const reapplied = !!marker.flaps;
  const { mergeUndone, ...base } = row.doc;
  void mergeUndone;
  const reason = `${donor.name} is ${keep.name}: ${decision.reasons.join("; ")}`;
  const merged: Drone = {
    ...base,
    mergedInto: keep.id,
    mergedAt: at,
    mergedBy: "auto",
    mergeReason: reason,
    mergeAuto: marker,
    updatedAt: at,
  };
  const cautioned = decision.cautions.length > 0;
  return runCatalogAction({
    kind: "merge_auto",
    actor,
    targets: [{ collection: "drones", id: donor.id }],
    postconditions: {
      donorId: donor.id,
      mergedInto: keep.id,
      noActiveRelationBetween: [donor.id, keep.id],
      notDistinct: [donor.id, keep.id],
    },
    forward: [{ collection: "drones", id: donor.id, expectedRevision: row.rev, doc: merged }],
    inverse: [{ collection: "drones", id: donor.id, expectedRevision: null, doc: row.doc }],
    evidence: { reasons: decision.reasons, cautions: decision.cautions, ...marker.evidence },
    ledger: {
      action: "merge_auto_applied",
      actor,
      actorKind: "system",
      targetCollection: "drones",
      targetId: donor.id,
      category: MERGE_AUTO_CATEGORY,
      before: { mergedInto: null },
      after: {
        mergedInto: keep.id,
        mergeAuto: marker,
        ...(reapplied ? { reapplied: true, flaps: marker.flaps } : {}),
      },
      reason: `${reason}${cautioned ? ` (cautions: ${decision.cautions.join("; ")})` : ""}${args.note ? `; ${args.note}` : ""}`,
      confidence: null,
      reversible: true,
    },
  });
}

export async function runMergePromotion(
  opts: { now?: Date; maxApply?: number; maxChecks?: number } = {},
): Promise<MergePromotionReport> {
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  if (!autonomySwitchEnabled("identity_merge")) {
    // An analyst's unmerge is finished even with the loop off: the switch stops automatic
    // merging, not the re-filing and the ledger event that an analyst's undo is owed.
    const requeued = await settleUndoneMerges(await services.backend.documents());
    return { ...skipped("switched off"), requeued };
  }
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const maxApply =
    opts.maxApply ??
    (await readLoopCap("identity:merges", ["merge_auto_applied"], MAX_APPLY_PER_RUN, now)).cap;
  const maxChecks = opts.maxChecks ?? MAX_CHECKS_PER_RUN;

  const documents = await services.backend.documents();
  const rows = new Map<string, { doc: Drone; rev: number }>();
  const reload = async () => {
    rows.clear();
    for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  };
  await reload();
  const stored = () => [...rows.values()].map((r) => r.doc);

  const independence = await loadIndependence(documents, now);
  const report: MergePromotionReport = {
    ...skipped("ok"),
    ran: true,
    get independence() {
      return independence.note;
    },
  };
  const touched = new Set<string>();

  /** Write a donor's document at the revision this run read; false when it moved on. */
  const save = async (doc: Drone): Promise<boolean> => {
    const row = rows.get(doc.id);
    if (!row) return false;
    try {
      const rev = await documents.put("drones", doc, row.rev);
      rows.set(doc.id, { doc, rev });
      return true;
    } catch (e) {
      if (e instanceof DocumentConflictError) return false;
      throw e;
    }
  };

  /** Each alias read counts against the run's reads. */
  const supportFor = (keep: Drone, donor: Drone, view: readonly Drone[]) =>
    readPairSupport(independence.ctx, keep, donor, view, () => {
      if (report.checked >= maxChecks) return false;
      report.checked++;
      return true;
    });

  /** The decision for a pair, reading the reports only when it can change the answer. */
  const decide = async (keep: Drone, donor: Drone, view: readonly Drone[]) => {
    const ctx = { stored: stored(), now: now.getTime() };
    if (!needsSupport(keep, donor, ctx)) return { decision: mergeGate(keep, donor, ctx) };
    report.checked++;
    const support = await supportFor(keep, donor, view);
    return { decision: mergeGate(keep, donor, { ...ctx, support }), support };
  };

  /**
   * The gate again on both groups as stored now, with the reports already read. Only the donor's
   * write is revision-checked, so a relation or a different-systems mark the keeper gained while
   * the run read the archive would otherwise go unseen until the nightly invariants.
   */
  const stillPasses = async (keepId: string, donorId: string, support?: MergeSupport) => {
    await reload();
    const fresh = catalogueView(stored());
    const keep = fresh.find((v) => (v.viewOf ?? [v.id]).includes(keepId));
    const donor = fresh.find((v) => (v.viewOf ?? [v.id]).includes(donorId));
    if (!keep || !donor || keep.id === donor.id) return false;
    const ctx = { stored: stored(), now: now.getTime(), ...(support ? { support } : {}) };
    return mergeGate(keep, donor, ctx).pass;
  };

  const settle = async () => {
    report.requeued += await settleUndoneMerges(documents);
    await reload();
  };
  await settle();

  // 1. Withdraw what no longer holds. Done first, so a withdrawal is never starved by merges.
  const current = stored();
  const auto = current.filter(
    (d) =>
      d.mergedInto &&
      d.mergedBy === "auto" &&
      d.mergeAuto &&
      !d.mergeAuto.revokedAt &&
      !d.mergeReview &&
      olderThan(d.mergeAuto.checkedAt ?? d.mergeAuto.at, now.getTime()),
  );
  for (const donorDoc of auto) {
    if (report.checked >= maxChecks) break;
    const marker = donorDoc.mergeAuto!;
    const into = donorDoc.mergedInto!;
    // The pair as it would stand without this redirect: two groups, judged again from scratch.
    const separate = stored().map((d) => (d.id === donorDoc.id ? stripRedirect(d) : d));
    const view = catalogueView(separate);
    const keep = view.find((v) => (v.viewOf ?? [v.id]).includes(into));
    const donor = view.find((v) => v.id === donorDoc.id);
    report.checked++;
    let decision: MergeDecision | undefined;
    if (keep && donor) {
      // A jury merge stands on the readers' quotes while no block appears: the evidence it rested
      // on goes back into the gate, which still refuses on every hard block.
      const ctx = {
        stored: separate,
        now: now.getTime(),
        ...(marker.evidence.jury ? { jury: marker.evidence.jury } : {}),
      };
      decision = needsSupport(keep, donor, ctx)
        ? mergeGate(keep, donor, { ...ctx, support: await supportFor(keep, donor, view) })
        : mergeGate(keep, donor, ctx);
    }
    const fresh = rows.get(donorDoc.id)?.doc;
    if (!fresh || fresh.mergedInto !== into) continue;
    if (decision?.pass) {
      await save({ ...fresh, mergeAuto: { ...marker, checkedAt: at } });
      continue;
    }
    const why = !decision
      ? "the entry it was merged into is gone"
      : decision.blocks.length
        ? decision.blocks.join("; ")
        : "no reason holds any more";
    const withdrawn = withdrawnMergeDoc(fresh, why, at, decision?.evidence.evidenceCount);
    if (!withdrawn || !(await save(withdrawn))) continue;
    touched.add(donorDoc.id);
    report.withdrawn.push(donorDoc.id);
    await recordAutonomyEvent(
      mergeUnappliedEvent({
        donor: fresh,
        actor: "identity:merges",
        reason: `${donorDoc.name} is no longer merged into ${into}: ${why}`,
        after: { reasons: decision?.reasons ?? [], blocks: decision?.blocks ?? [] },
      }),
    );
  }

  // 2. Merge what the catalogue or the archive supports, up to the cap.
  const view = catalogueView(stored());
  const candidates = mergeCandidates(view);
  // Without remembering where it stopped, a run starts further on each hour.
  const start = candidates.length
    ? (Math.floor(now.getTime() / 3_600_000) * maxChecks) % candidates.length
    : 0;
  const rotation = [...candidates.slice(start), ...candidates.slice(0, start)];
  // The pairs where the catalogue disagrees with itself most go first (tension.ts); the sort is
  // stable, so within one score the moving start above is the tie-break and nothing starves.
  const tension = tensionScores(tensionQueue(stored(), view));
  const pairScore = (p: { a: Drone; b: Drone }) =>
    (tension.get(p.a.id) ?? 0) + (tension.get(p.b.id) ?? 0);
  const rotated = [...rotation].sort((x, y) => pairScore(y) - pairScore(x));
  // A pair whose reports were read and refused is left alone for a day, so a high-tension pair
  // that keeps failing cannot take the reads every hour. The note sits on the lower id's document.
  const pairId = (p: { a: Drone; b: Drone }) =>
    p.a.id < p.b.id ? `${p.a.id}|${p.b.id}` : `${p.b.id}|${p.a.id}`;
  const refusedRecently = (p: { a: Drone; b: Drone }) => {
    const lower = rows.get(p.a.id < p.b.id ? p.a.id : p.b.id)?.doc;
    const note = lower?.mergeChecks?.find((c) => c.pair === pairId(p));
    return !!note && now.getTime() - Date.parse(note.at) < REFUSED_PAIR_MS;
  };
  const noteRefused = async (p: { a: Drone; b: Drone }) => {
    const doc = rows.get(p.a.id < p.b.id ? p.a.id : p.b.id)?.doc;
    if (!doc) return;
    const key = pairId(p);
    const kept = (doc.mergeChecks ?? []).filter((c) => c.pair !== key);
    const mergeChecks = [{ pair: key, at }, ...kept].slice(0, MAX_PAIR_CHECKS);
    // updatedAt stays: a note about what was read is not a change to the entry.
    await save({ ...doc, mergeChecks });
  };
  const retired = new Set<string>();
  for (const pair of rotated) {
    if (report.applied.length >= maxApply || report.checked >= maxChecks) break;
    if (retired.has(pair.a.id) || retired.has(pair.b.id)) continue;
    if (touched.has(pair.a.id) || touched.has(pair.b.id)) continue;
    const { keep, donor } = chooseKeeper(pair.a, pair.b);
    // The note saves the reads. A pair the catalogue alone now settles needs none, so an older
    // refusal does not hold it (FP-5 waited a day on one after its nickname had become a reason).
    if (refusedRecently(pair) && needsSupport(keep, donor, { stored: stored() })) continue;
    const readBefore = report.checked;
    const { decision, support } = await decide(keep, donor, view);
    if (!decision.pass) {
      if (report.checked > readBefore) await noteRefused(pair);
      continue;
    }
    const cautioned = decision.cautions.length > 0;
    if (cautioned && report.cautioned >= MAX_CAUTIONED_PER_RUN) continue;
    if (!(await stillPasses(keep.id, donor.id, support))) continue;
    const row = rows.get(donor.id);
    if (!row) continue;
    const result = await applyAutoMerge({
      keep,
      donor,
      decision,
      row,
      stored: stored(),
      at,
      actor: "identity:merges",
    });
    if (result.status !== "applied") continue;
    retired.add(donor.id);
    retired.add(keep.id);
    report.applied.push(`${donor.id}->${keep.id}`);
    if (cautioned) report.cautioned++;
  }

  await settle();
  return report;
}

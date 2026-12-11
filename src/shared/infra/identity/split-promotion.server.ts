import type { SupportPost } from "@/entities/drone/alias-support";
import { aliasReplayTargets } from "@/entities/drone/claim-lineage";
import { catalogueView } from "@/entities/drone/identity-group";
import { relationGate, relationSupport } from "@/entities/drone/relation-support";
import { variantClaim } from "@/entities/drone/relation-auto";
import {
  analystUndidSplit,
  settleAnalystUndo,
  splitCandidates,
  splitChildId,
  splitDocs,
  splitGate,
  splitProbe,
  SPLIT_AUTO_CATEGORY,
  unsplitDocs,
  withoutName,
} from "@/entities/drone/split-gate";
import { isRelationActive } from "@/entities/drone/system-hierarchy";
import type { Drone } from "@/entities/drone/types";
import { DocumentConflictError, type ServerDocumentStore } from "@/shared/contracts/store";
import { runCatalogAction } from "@/shared/infra/autonomy/catalog-actions.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { requeueForReanalysis } from "@/shared/infra/evaluation/rule-sandbox-replay.server";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The identity loop for splits: a name form an entry answers to becomes its own entry when the
 * reports say it is a variant of that entry (entities/drone/split-gate.ts), and the split is taken
 * back when that stops holding.
 *
 * Why it may run without an analyst:
 * - the decision is deterministic and reads the reports, never a model: two independent sources
 *   state the variant relation and none contradict it;
 * - it writes no analyst verdict: the alias leaves the parent, the new entry records exactly what
 *   it took, and the posts filed through the name are handed back to the reading pipeline;
 * - both documents are written as one journaled action with the exact inverse, and the ledger
 *   records every split and withdrawal;
 * - a withdrawal redirects the new entry into the parent and returns the name, so nothing is
 *   deleted and whatever was filed under it since still shows under the parent;
 * - the cap per run comes from the loop's own ledger (autonomy/loop-cap.ts);
 * - the analyst outranks it: merging a split back is the analyst's undo, and that name is never
 *   split off that parent again.
 */

export const MAX_SPLITS_PER_RUN = 5;
/** Names whose reports are read, or splits rechecked, in one run. */
export const MAX_SPLIT_CHECKS_PER_RUN = 20;
export const SPLIT_RECHECK_MS = 24 * 3_600_000;
export const POSTS_PER_NAME = 300;
/** Posts one split may hand back for re-reading. */
export const MAX_REFILE_POSTS = 200;
export const SPLITS_ACTOR = "identity:splits";

export interface SplitPromotionReport {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  /** Analysts' merges of a split back into its parent, recorded this run. */
  undone: string[];
  /** Posts handed back for re-reading. */
  requeued: number;
  /** What the independence counting knew this run (echo networks, or why it ran on attribution alone). */
  independence?: string;
}

const skipped = (reason: string): SplitPromotionReport => ({
  ran: false,
  reason,
  checked: 0,
  applied: [],
  withdrawn: [],
  undone: [],
  requeued: 0,
});

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

/** The ledger event for an automatic split taken back. Shared with the invariants' breaker. */
export function splitUnappliedEvent(args: {
  child: Drone;
  actor: string;
  actorKind?: "system" | "analyst";
  reason: string;
}): EventInput {
  return {
    action: "split_auto_unapplied",
    actor: args.actor,
    actorKind: args.actorKind ?? "system",
    targetCollection: "drones",
    targetId: args.child.id,
    category: SPLIT_AUTO_CATEGORY,
    before: { name: args.child.name, from: args.child.splitAuto?.from },
    after: { mergedInto: args.child.splitAuto?.from },
    reason: args.reason,
    reversible: true,
  };
}

/**
 * Take one split back through its own documents: the entry split off first (redirected), then the
 * parent (the name returned), each at the revision the caller read. If the parent write loses a
 * race, the group still answers to the name through the redirected entry.
 */
export async function withdrawSplit(
  documents: ServerDocumentStore,
  rows: Map<string, { doc: Drone; rev: number }>,
  child: Drone,
  reason: string,
  at: string,
  evidenceNow?: number,
): Promise<boolean> {
  const parentRow = child.splitAuto ? rows.get(child.splitAuto.from) : undefined;
  const childRow = rows.get(child.id);
  if (!parentRow || !childRow) return false;
  const next = unsplitDocs(childRow.doc, parentRow.doc, reason, at, evidenceNow);
  if (!next) return false;
  try {
    rows.set(child.id, {
      doc: next.child,
      rev: await documents.put("drones", next.child, childRow.rev),
    });
  } catch (e) {
    if (e instanceof DocumentConflictError) return false;
    throw e;
  }
  try {
    rows.set(next.parent.id, {
      doc: next.parent,
      rev: await documents.put("drones", next.parent, parentRow.rev),
    });
  } catch (e) {
    if (!(e instanceof DocumentConflictError)) throw e;
  }
  return true;
}

const olderThan = (at: string | undefined, now: number) => {
  const t = Date.parse(at ?? "");
  return Number.isNaN(t) || now - t >= SPLIT_RECHECK_MS;
};

export async function runSplitPromotion(
  opts: { now?: Date; maxApply?: number; maxChecks?: number } = {},
): Promise<SplitPromotionReport> {
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const documents = await services.backend.documents();
  const rows = new Map<string, { doc: Drone; rev: number }>();
  const reload = async () => {
    rows.clear();
    for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  };
  await reload();
  const stored = () => [...rows.values()].map((r) => r.doc);
  const save = async (doc: Drone): Promise<boolean> => {
    const row = rows.get(doc.id);
    if (!row) return false;
    try {
      rows.set(doc.id, { doc, rev: await documents.put("drones", doc, row.rev) });
      return true;
    } catch (e) {
      if (e instanceof DocumentConflictError) return false;
      throw e;
    }
  };

  // 0. An analyst who merged a split back is owed the record, whether or not the loop runs.
  const undone: string[] = [];
  for (const child of stored()) {
    if (!analystUndidSplit(child, stored())) continue;
    if (!(await save(settleAnalystUndo(child, at)))) continue;
    undone.push(child.id);
    await recordAutonomyEvent(
      splitUnappliedEvent({
        child,
        actor: "analyst",
        actorKind: "analyst",
        reason: `an analyst merged ${child.name} back into ${child.splitAuto!.from}; that name is not split off again`,
      }),
    );
  }
  if (!autonomySwitchEnabled("identity_split")) return { ...skipped("switched off"), undone };

  const maxApply =
    opts.maxApply ??
    (await readLoopCap(SPLITS_ACTOR, ["split_auto_applied"], MAX_SPLITS_PER_RUN, now)).cap;
  const maxChecks = opts.maxChecks ?? MAX_SPLIT_CHECKS_PER_RUN;
  const independence = await loadIndependence(documents, now);
  const report: SplitPromotionReport = {
    ...skipped("ok"),
    ran: true,
    undone,
    get independence() {
      return independence.note;
    },
  };

  const postsFor = async (name: string): Promise<SupportPost[]> => {
    report.checked++;
    const found = await services.verification.postsMentioning(name, POSTS_PER_NAME);
    return found.map((r) => ({
      id: r.id,
      outlet: r.sourceName ?? "",
      text: r.text,
      ...(r.contentHash ? { contentHash: r.contentHash } : {}),
      ...(r.photos?.length ? { photos: r.photos } : {}),
      ...(r.publishedAt ? { publishedAt: r.publishedAt } : {}),
      ...(r.injectionSuspect ? { injectionFlagged: true } : {}),
      ...(r.injectionCleared ? { injectionCleared: true } : {}),
    }));
  };
  /** Everyone but the two sides, as the reports' rivals. */
  const othersThan = (ids: readonly string[]) =>
    catalogueView(stored()).filter((v) => !(v.viewOf ?? [v.id]).some((id) => ids.includes(id)));

  // 1. Recheck what was split a day ago or more, first, so a withdrawal is never starved.
  const active = stored().filter(
    (d) =>
      d.splitAuto &&
      !d.splitAuto.revokedAt &&
      !d.splitReview &&
      !d.mergedInto &&
      olderThan(d.splitAuto.checkedAt ?? d.splitAuto.at, now.getTime()),
  );
  for (const child of active) {
    if (report.checked >= maxChecks) break;
    const marker = child.splitAuto!;
    const parent = rows.get(marker.from)?.doc;
    if (!parent) continue;
    const relation = variantClaim(child, parent.id);
    // An analyst who ruled on the relation has taken the pair over: the loop leaves it alone.
    if (relation?.review) {
      await save({ ...child, splitAuto: { ...marker, checkedAt: at } });
      continue;
    }
    let why: string | undefined;
    let evidenceNow: number | undefined;
    if (!relation || !isRelationActive(relation)) why = "its variant relation was withdrawn";
    else {
      const support = relationSupport(
        child,
        parent,
        othersThan([child.id, parent.id]),
        await postsFor(child.name),
        independence.ctx,
      );
      evidenceNow = support.sources;
      const gate = relationGate(support);
      if (!gate.pass) why = `the reports no longer say so: ${gate.reasons.join("; ")}`;
    }
    if (!why) {
      await save({ ...child, splitAuto: { ...marker, checkedAt: at } });
      continue;
    }
    if (!(await withdrawSplit(documents, rows, child, why, at, evidenceNow))) continue;
    report.withdrawn.push(child.id);
    await recordAutonomyEvent(
      splitUnappliedEvent({
        child,
        actor: SPLITS_ACTOR,
        reason: `${child.name} is no longer split off ${parent.name}: ${why}`,
      }),
    );
  }

  // 2. Split what the reports support, up to the cap. A start that moves each hour means a run
  //    needs no memory of where the last one stopped.
  const candidates = splitCandidates(stored());
  const start = candidates.length
    ? (Math.floor(now.getTime() / 3_600_000) * maxChecks) % candidates.length
    : 0;
  const rotation = [...candidates.slice(start), ...candidates.slice(0, start)];
  const touched = new Set<string>(report.withdrawn);
  for (const candidate of rotation) {
    if (report.applied.length >= maxApply || report.checked >= maxChecks) break;
    const { parent, claim, past } = candidate;
    if (touched.has(parent.id)) continue;
    const name = claim.alias;
    const support = relationSupport(
      splitProbe(parent, name),
      withoutName(parent, name),
      othersThan([parent.id, ...(past ? [past.id] : [])]),
      await postsFor(name),
      independence.ctx,
    );
    const decision = splitGate(candidate, support, now.getTime());
    if (!decision.pass) continue;

    // The parent as stored now: the gate read the catalogue before the archive.
    const parentRow = rows.get(parent.id);
    const pastRow = past ? rows.get(past.id) : undefined;
    if (!parentRow || (past && !pastRow)) continue;
    const childId = pastRow?.doc.id ?? splitChildId(name, new Set(stored().map((d) => d.id)));
    const docs = splitDocs({
      parent: parentRow.doc,
      name,
      childId,
      ...(pastRow ? { existing: pastRow.doc } : {}),
      support,
      reasons: decision.reasons,
      catalog: stored(),
      at,
    });
    if (!docs) continue;
    const reapplied = !!docs.marker.flaps;
    const result = await runCatalogAction({
      kind: "split_auto",
      actor: SPLITS_ACTOR,
      targets: [
        { collection: "drones", id: parent.id },
        { collection: "drones", id: childId },
      ],
      postconditions: { childId, variantOf: parent.id, nameOn: childId },
      forward: [
        { collection: "drones", id: parent.id, expectedRevision: parentRow.rev, doc: docs.parent },
        {
          collection: "drones",
          id: childId,
          expectedRevision: pastRow?.rev ?? null,
          doc: docs.child,
        },
      ],
      inverse: [
        { collection: "drones", id: parent.id, expectedRevision: null, doc: parentRow.doc },
        { collection: "drones", id: childId, expectedRevision: null, doc: pastRow?.doc ?? null },
      ],
      evidence: { reasons: decision.reasons, quotes: support.quotes, sources: support.sources },
      ledger: {
        action: "split_auto_applied",
        actor: SPLITS_ACTOR,
        actorKind: "system",
        targetCollection: "drones",
        targetId: childId,
        category: SPLIT_AUTO_CATEGORY,
        before: { parent: parent.id, alias: name },
        after: {
          child: childId,
          name,
          sources: support.sources,
          quotes: support.quotes,
          ...(reapplied ? { reapplied: true, flaps: docs.marker.flaps } : {}),
        },
        reason: `${name} split off ${parent.name}: ${decision.reasons.join("; ")}`,
        confidence: null,
        reversible: true,
      },
    });
    if (result.status !== "applied") continue;
    touched.add(parent.id);
    report.applied.push(`${parent.id}->${childId}`);
    // The posts filed through the name are read again: the name now answers to the new entry.
    const ids = aliasReplayTargets([parentRow.doc], parent.id, [name]).dispatchIds;
    if (ids.length) {
      const { requeued } = await requeueForReanalysis(documents, ids.slice(0, MAX_REFILE_POSTS));
      report.requeued += requeued.length;
    }
    await reload();
  }
  return report;
}

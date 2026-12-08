import { autoRevokeAlias } from "@/entities/drone/alias-claims";
import {
  catalogInvariants,
  INVARIANT_NAMES,
  type InvariantName,
  type Owner,
} from "@/entities/drone/catalog-invariants";
import { withdrawFamilyClass } from "@/entities/drone/family-class";
import { catalogueView } from "@/entities/drone/identity-group";
import { withdrawOriginFill } from "@/entities/drone/origin-audit";
import { autoRevokeRelation } from "@/entities/drone/relation-auto";
import { revokeKeyMapping } from "@/entities/drone/spec-key-healing";
import type { Drone } from "@/entities/drone/types";
import type { AutonomyEventKind } from "@/shared/contracts/verification";
import { DocumentConflictError } from "@/shared/contracts/store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { MAX_ORIGIN_FILLS_PER_RUN } from "@/shared/infra/ingest/repair-catalog";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import {
  aliasUnappliedEvent,
  MAX_APPLY_PER_RUN as MAX_ALIASES,
  requeueAliasPosts,
} from "@/shared/infra/identity/alias-promotion.server";
import {
  mergeUnappliedEvent,
  MAX_APPLY_PER_RUN as MAX_MERGES,
  settleUndoneMerges,
  withdrawnMergeDoc,
} from "@/shared/infra/identity/merge-promotion.server";
import {
  MAX_RELATIONS_PER_RUN,
  relationUnappliedEvent,
} from "@/shared/infra/identity/relation-promotion.server";
import {
  MAX_KEYS_PER_RUN,
  specKeyUnmappedEvent,
} from "@/shared/infra/identity/spec-key-healing.server";
import {
  MAX_SPLITS_PER_RUN,
  SPLITS_ACTOR,
  splitUnappliedEvent,
  withdrawSplit,
} from "@/shared/infra/identity/split-promotion.server";
import {
  FAMILIES_ACTOR,
  familyUnappliedEvent,
  MAX_FAMILY_CLASSES_PER_RUN,
} from "./family-promotion.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The nightly check of the catalogue (docs/self-healing-identity-plan.md, section 9), and the
 * breaker that stops and then reverts a category of autonomous decisions whose reversal rate says
 * it is wrong.
 *
 * Why it may act without an analyst: it only ever takes back what a loop did on its own, through
 * that loop's own withdrawal (the same function, the same ledger event kind, the same re-filing of
 * claims), and it never touches a decision an analyst made: a violation whose every candidate is
 * an analyst's has no owner and is only counted. It is bounded: at most `MAX_WITHDRAWALS` an
 * invariant run and `MAX_BREAKER_WITHDRAWALS` for the breaker. It writes stored documents only,
 * never a catalogue view. Every withdrawal is a ledger event with the invariant or the breaker as
 * its reason and \`identity:invariants\` as its actor, and one heartbeat event says what the run found.
 */

export const MAX_WITHDRAWALS = 20;
export const MAX_BREAKER_WITHDRAWALS = 50;
/** The breaker reverts what was applied since this long ago: what the paused category did last. */
export const BREAKER_WINDOW_MS = 24 * 3_600_000;
export const INVARIANTS_ACTOR = "identity:invariants";

/** What a withdrawal takes back, in the terms of the loop that made it. */
type Ref =
  | { kind: "alias" | "relation"; droneId: string; claimId: string }
  | { kind: "merge" | "origin" | "split" | "family"; droneId: string }
  | { kind: "spec_key"; key: string };

interface Category {
  name: "aliases" | "relations" | "merges" | "splits" | "families" | "origin" | "spec_keys";
  loop: string;
  applied: AutonomyEventKind;
  max: number;
  /** The decision a ledger event of this category is about, from its target id. */
  refOf(targetId: string): Ref | undefined;
}

const split = (targetId: string) => {
  const at = targetId.lastIndexOf("/");
  return at > 0 ? { droneId: targetId.slice(0, at), claimId: targetId.slice(at + 1) } : undefined;
};

export const BREAKER_CATEGORIES: readonly Category[] = [
  {
    name: "aliases",
    loop: "identity:aliases",
    applied: "alias_auto_applied",
    max: MAX_ALIASES,
    refOf: (id) => {
      const s = split(id);
      return s && { kind: "alias", ...s };
    },
  },
  {
    name: "relations",
    loop: "identity:relations",
    applied: "relation_auto_applied",
    max: MAX_RELATIONS_PER_RUN,
    refOf: (id) => {
      const s = split(id);
      return s && { kind: "relation", ...s };
    },
  },
  {
    name: "merges",
    loop: "identity:merges",
    applied: "merge_auto_applied",
    max: MAX_MERGES,
    refOf: (id) => ({ kind: "merge", droneId: id }),
  },
  {
    name: "splits",
    loop: SPLITS_ACTOR,
    applied: "split_auto_applied",
    max: MAX_SPLITS_PER_RUN,
    refOf: (id) => ({ kind: "split", droneId: id }),
  },
  {
    name: "families",
    loop: FAMILIES_ACTOR,
    applied: "family_class_auto_applied",
    max: MAX_FAMILY_CLASSES_PER_RUN,
    refOf: (id) => ({ kind: "family", droneId: id }),
  },
  {
    name: "origin",
    loop: "identity:origin",
    applied: "origin_auto_applied",
    max: MAX_ORIGIN_FILLS_PER_RUN,
    refOf: (id) => ({ kind: "origin", droneId: id }),
  },
  {
    name: "spec_keys",
    loop: "identity:spec-keys",
    applied: "spec_key_mapped",
    max: MAX_KEYS_PER_RUN,
    refOf: (key) => ({ kind: "spec_key", key }),
  },
];

export interface InvariantsReport {
  ran: boolean;
  reason: string;
  /** Violations found, per invariant. */
  violations: Record<InvariantName, number>;
  /** Decisions taken back, by the invariants and by the breaker. */
  withdrawn: string[];
  /** Violations nobody's decision explains: counted, not fixed. */
  reportOnly: number;
  /** Categories whose cap is 0. */
  paused: string[];
  /** Withdrawals that could not be written (the document moved on, or the decision was gone). */
  skipped: number;
}

const emptyViolations = () =>
  Object.fromEntries(INVARIANT_NAMES.map((n) => [n, 0])) as Record<InvariantName, number>;

const skipped = (reason: string): InvariantsReport => ({
  ran: false,
  reason,
  violations: emptyViolations(),
  withdrawn: [],
  reportOnly: 0,
  paused: [],
  skipped: 0,
});

const refKey = (r: Ref) =>
  r.kind === "spec_key"
    ? `spec_key:${r.key}`
    : `${r.kind}:${r.droneId}${"claimId" in r ? `/${r.claimId}` : ""}`;

export async function runInvariantsAndBreaker(
  opts: { now?: Date; maxWithdrawals?: number; maxBreaker?: number } = {},
): Promise<InvariantsReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_invariants")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const documents = await services.backend.documents();

  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  const stored = () => [...rows.values()].map((r) => r.doc);

  const report: InvariantsReport = { ...skipped("ok"), ran: true };
  const replay: { droneId: string; alias: string }[] = [];
  let mergesWithdrawn = 0;

  /** Write a stored document at the revision this run read; false when it moved on. */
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

  /**
   * Take one decision back through its loop's own withdrawal. False when it is no longer in force
   * (already withdrawn, an analyst has ruled on it since) or the document moved on: nothing is
   * written then.
   */
  const withdraw = async (ref: Ref, reason: string): Promise<boolean> => {
    if (ref.kind === "spec_key") {
      let semantic: string | undefined;
      let touched = 0;
      for (const row of [...rows.values()]) {
        const mapped = row.doc.specs.find((s) => s.key === ref.key && s.semanticAuto);
        const next = revokeKeyMapping(row.doc, ref.key);
        if (!next || !(await save(next))) continue;
        semantic ??= mapped?.semantic;
        touched++;
      }
      if (!touched) return false;
      await recordAutonomyEvent(
        specKeyUnmappedEvent({
          key: ref.key,
          semantic,
          actor: INVARIANTS_ACTOR,
          reason: `${reason} (${touched} entr${touched === 1 ? "y" : "ies"} restored)`,
        }),
      );
      return true;
    }
    const doc = rows.get(ref.droneId)?.doc;
    if (!doc) return false;
    if (ref.kind === "alias") {
      const claim = doc.aliasClaims?.find((c) => c.id === ref.claimId);
      if (!claim?.auto || claim.auto.revokedAt || claim.review || claim.status !== "verified")
        return false;
      const next = autoRevokeAlias(doc, ref.claimId, reason, at);
      if (!next || next === doc || !(await save(next))) return false;
      replay.push({ droneId: doc.id, alias: claim.alias });
      await recordAutonomyEvent(
        aliasUnappliedEvent({
          drone: doc,
          claim,
          actor: INVARIANTS_ACTOR,
          reason: `${reason} (${doc.name}: alias "${claim.alias}" withdrawn)`,
        }),
      );
      return true;
    }
    if (ref.kind === "relation") {
      const claim = doc.relations?.find((r) => r.id === ref.claimId);
      if (!claim || claim.status !== "verified") return false;
      const next = autoRevokeRelation(doc, ref.claimId, reason, at);
      if (!next || !(await save(next))) return false;
      await recordAutonomyEvent(
        relationUnappliedEvent({
          child: doc,
          claim,
          actor: INVARIANTS_ACTOR,
          reason: `${reason} (${doc.name}: ${claim.kind} ${claim.targetSystemId} withdrawn)`,
        }),
      );
      return true;
    }
    if (ref.kind === "merge") {
      const next = withdrawnMergeDoc(doc, reason, at);
      if (!next || !(await save(next))) return false;
      mergesWithdrawn++;
      await recordAutonomyEvent(
        mergeUnappliedEvent({
          donor: doc,
          actor: INVARIANTS_ACTOR,
          reason: `${reason} (${doc.name} is no longer merged into ${doc.mergedInto})`,
        }),
      );
      return true;
    }
    if (ref.kind === "split") {
      if (!(await withdrawSplit(documents, rows, doc, reason, at))) return false;
      await recordAutonomyEvent(
        splitUnappliedEvent({
          child: doc,
          actor: INVARIANTS_ACTOR,
          reason: `${reason} (${doc.name} is redirected back into ${doc.splitAuto?.from})`,
        }),
      );
      return true;
    }
    if (ref.kind === "family") {
      const next = withdrawFamilyClass(doc, reason, at);
      if (!next || !(await save(next))) return false;
      await recordAutonomyEvent(
        familyUnappliedEvent({
          drone: doc,
          actor: INVARIANTS_ACTOR,
          reason: `${reason} (${doc.name} is no longer classed a family)`,
        }),
      );
      return true;
    }
    const auto = doc.originAuto;
    const next = withdrawOriginFill(doc, reason, at);
    if (!auto || !next || !(await save(next))) return false;
    await recordAutonomyEvent({
      action: "origin_auto_unapplied",
      actor: INVARIANTS_ACTOR,
      actorKind: "system",
      targetCollection: "drones",
      targetId: doc.id,
      category: "origin_fill",
      before: { origin: auto.origin, reports: auto.reports, sources: auto.sources },
      after: { origin: auto.previous },
      reason: `${reason} (${doc.name}: origin ${auto.origin} withdrawn, ${auto.previous} restored)`,
      reversible: true,
    });
    return true;
  };

  const take = async (ref: Ref, reason: string): Promise<boolean> => {
    const done = await withdraw(ref, reason);
    if (done) report.withdrawn.push(refKey(ref));
    else report.skipped++;
    return done;
  };

  // (i) Invariants: a violation with an owner has the owner's decision taken back.
  const maxWithdrawals = opts.maxWithdrawals ?? MAX_WITHDRAWALS;
  const tried = new Set<string>();
  let byInvariants = 0;
  const violations = catalogInvariants(stored(), catalogueView(stored()));
  for (const v of violations) {
    report.violations[v.invariant]++;
    if (!v.owner) {
      report.reportOnly++;
      continue;
    }
    const ref = ownerRef(v.owner);
    if (byInvariants >= maxWithdrawals || tried.has(refKey(ref))) continue;
    tried.add(refKey(ref));
    if (await take(ref, `invariant ${v.invariant}: ${v.detail}`)) byInvariants++;
  }

  // (ii) Breaker: a paused category stopped applying (its cap is 0), so what it applied in the
  // last day and that still stands is taken back, newest first.
  let byBreaker = 0;
  const maxBreaker = opts.maxBreaker ?? MAX_BREAKER_WITHDRAWALS;
  for (const category of BREAKER_CATEGORIES) {
    const cap = await readLoopCap(category.loop, [category.applied], category.max, now);
    if (cap.cap > 0) continue;
    report.paused.push(category.name);
    const recent = (await services.ledger.byActions([category.applied], 2000))
      .filter((e) => {
        const age = now.getTime() - Date.parse(e.at);
        return !e.reversedBy && age <= BREAKER_WINDOW_MS;
      })
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    for (const e of recent) {
      if (byBreaker >= maxBreaker) break;
      const ref = category.refOf(e.targetId);
      if (!ref || tried.has(refKey(ref))) continue;
      tried.add(refKey(ref));
      if (await take(ref, `breaker: ${cap.reason}`)) byBreaker++;
    }
  }

  // Taking decisions back must also take back what they filed: the posts read through a withdrawn
  // alias, and those filed under a keeper since a merge.
  if (replay.length) await requeueAliasPosts(documents, stored(), replay);
  if (mergesWithdrawn) await settleUndoneMerges(documents);

  await recordAutonomyEvent({
    action: "identity_invariants_run",
    actor: INVARIANTS_ACTOR,
    actorKind: "system",
    targetCollection: "drones",
    targetId: "catalogue",
    verdict: report.withdrawn.length ? "withdrew" : "clean",
    after: {
      violations: report.violations,
      withdrawn: report.withdrawn.length,
      byInvariants,
      byBreaker,
      reportOnly: report.reportOnly,
      paused: report.paused,
    },
    reason:
      `${violations.length} violation(s), ${report.withdrawn.length} decision(s) withdrawn, ` +
      `${report.reportOnly} report-only, ${report.paused.length} categor${report.paused.length === 1 ? "y" : "ies"} paused`,
    reversible: false,
  });
  return report;
}

function ownerRef(o: Owner): Ref {
  return o.kind === "alias" || o.kind === "relation"
    ? { kind: o.kind, droneId: o.droneId, claimId: o.claimId! }
    : { kind: o.kind, droneId: o.droneId };
}

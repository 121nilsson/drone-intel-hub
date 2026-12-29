import { autoRevokeAlias, restoreDemotedAlias } from "@/entities/drone/alias-claims";
import { demotionInForce } from "@/entities/drone/alias-demotion";
import { withoutDistinctMark, isMarkedDistinct } from "@/entities/drone/duplicate-jury";
import { withdrawRetirement } from "@/entities/drone/entry-retirement";
import { withdrawFamilyClass } from "@/entities/drone/family-class";
import { withdrawFlightProfile } from "@/entities/drone/flight-profile-class";
import { makerLink, withoutFoundQuote } from "@/entities/drone/maker-quote-marks";
import { withdrawOriginFill } from "@/entities/drone/origin-audit";
import { withdrawScope } from "@/entities/drone/scope-class";
import { autoRevokeRelation, restoreRelation } from "@/entities/drone/relation-auto";
import { revokeKeyMapping } from "@/entities/drone/spec-key-healing";
import type { Drone } from "@/entities/drone/types";
import { DocumentConflictError, type ServerDocumentStore } from "@/shared/contracts/store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { requeueForReanalysis } from "@/shared/infra/evaluation/rule-sandbox-replay.server";
import {
  aliasDemotionWithdrawnEvent,
  aliasUnappliedEvent,
  MAX_DEMOTION_REREADS,
  requeueAliasPosts,
} from "@/shared/infra/identity/alias-promotion.server";
import { makerQuoteWithdrawnEvent } from "@/shared/infra/identity/maker-quotes.server";
import {
  mergeUnappliedEvent,
  settleUndoneMerges,
  withdrawnMergeDoc,
} from "@/shared/infra/identity/merge-promotion.server";
import {
  relationDemotionWithdrawnEvent,
  relationUnappliedEvent,
} from "@/shared/infra/identity/relation-promotion.server";
import { specKeyUnmappedEvent } from "@/shared/infra/identity/spec-key-healing.server";
import { splitUnappliedEvent, withdrawSplit } from "@/shared/infra/identity/split-promotion.server";
import { withdrawTaxonomyMapping } from "@/shared/infra/taxonomy/taxonomy-healing.server";
import { distinctWithdrawnEvent } from "./distinct-events.server";
import { familyUnappliedEvent } from "./family-promotion.server";
import { scopeUnappliedEvent } from "./scope-promotion.server";
import { flightProfileUnappliedEvent } from "./flight-profile-promotion.server";
import { entryRestoredEvent } from "./retire-promotion.server";
import { withdrawExtractionHint } from "@/shared/infra/autonomy/extraction-hint-loop.server";

/**
 * Taking back one autonomous decision through the loop that made it: the same withdrawal, the same
 * ledger event kind, the same re-filing of the claims it touched. Shared by the nightly invariants
 * and breaker (invariants.server.ts) and the AI brake (jury.server.ts), so a decision is taken back
 * one way whoever asks. It never touches an analyst's decision: each loop's withdrawal refuses one.
 */

/** What a withdrawal takes back, in the terms of the loop that made it. */
export type DecisionRef =
  | { kind: "alias" | "relation"; droneId: string; claimId: string }
  /** A stored alias the system returned to candidate: the withdrawal makes it an alias again. */
  | { kind: "alias_demotion"; droneId: string; claimId: string }
  /** A stored relation the system returned to candidate: the withdrawal puts it back. */
  | { kind: "relation_demotion"; droneId: string; claimId: string }
  /** The quote found for a maker link: `claimId` is the link's role and organisation. */
  | { kind: "maker_quote"; droneId: string; claimId: string }
  /** A "two systems" mark of the duplicate jury: the pair is `droneId` and `claimId`, either way round. */
  | { kind: "distinct"; droneId: string; claimId: string }
  | { kind: "merge" | "split" | "family" | "retire"; droneId: string }
  /**
   * An origin the repair filled. `recount`: the fill was made when reports were counted and they
   * are fewer independent sources than a fill needs; it is recorded as `origin_fill_recounted`,
   * which does not mark the fill's event reversed, so a change of rule does not pause the loop.
   */
  | { kind: "origin"; droneId: string; recount?: true }
  | { kind: "spec_key"; key: string }
  /** A scope the system set: the withdrawal only clears it. */
  | { kind: "scope"; droneId: string }
  /** A flight profile the system set: the withdrawal clears it and redoes the bounds check. */
  | { kind: "flight_profile"; droneId: string }
  /** A propulsion string the taxonomy loop mapped onto a term: the taxonomy candidate's id. */
  | { kind: "taxonomy"; candidateId: string }
  /** An applied extraction hint, by its instance id: the withdrawal is one event. */
  | { kind: "hint"; instance: string };

export const decisionKey = (r: DecisionRef) =>
  r.kind === "spec_key"
    ? `spec_key:${r.key}`
    : r.kind === "taxonomy"
      ? `taxonomy:${r.candidateId}`
      : r.kind === "hint"
        ? `hint:${r.instance}`
        : `${r.kind}:${r.droneId}${"claimId" in r ? `/${r.claimId}` : ""}`;

/**
 * A withdrawer over the stored documents this run read (`rows`, updated as it writes). Call
 * `settle` once at the end: it re-files the posts read through withdrawn aliases and those filed
 * under a keeper since a withdrawn merge.
 */
export function decisionWithdrawal(
  documents: ServerDocumentStore,
  rows: Map<string, { doc: Drone; rev: number }>,
  at: string,
  actor: string,
) {
  const replay: { droneId: string; alias: string }[] = [];
  /** Posts a demotion handed back, to be read again now that the name is the entry's once more. */
  const rereads: string[] = [];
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
  const withdraw = async (ref: DecisionRef, reason: string): Promise<boolean> => {
    if (ref.kind === "hint") return await withdrawExtractionHint(ref.instance, reason, actor);
    if (ref.kind === "taxonomy")
      return await withdrawTaxonomyMapping(
        documents,
        [...rows.values()].map((r) => r.doc),
        save,
        ref.candidateId,
        reason,
        at,
        actor,
      );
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
          actor: actor,
          reason: `${reason} (${touched} entr${touched === 1 ? "y" : "ies"} restored)`,
        }),
      );
      return true;
    }
    const doc = rows.get(ref.droneId)?.doc;
    if (!doc) return false;
    if (ref.kind === "distinct") {
      // The mark is on both entries (or, after an interrupted write, on one): both are cleared.
      const other = rows.get(ref.claimId)?.doc;
      if (!other || !isMarkedDistinct(doc, other)) return false;
      let wrote = false;
      for (const [d, id] of [
        [doc, other.id],
        [other, doc.id],
      ] as const) {
        const next = withoutDistinctMark(d, id, at);
        if (next !== d && (await save(next))) wrote = true;
      }
      if (!wrote) return false;
      await recordAutonomyEvent(
        distinctWithdrawnEvent({
          a: doc,
          b: other,
          actor,
          reason: `${reason} (${doc.name} and ${other.name} are no longer marked as two systems)`,
        }),
      );
      return true;
    }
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
          actor: actor,
          reason: `${reason} (${doc.name}: alias "${claim.alias}" withdrawn)`,
        }),
      );
      return true;
    }
    if (ref.kind === "alias_demotion") {
      const claim = doc.aliasClaims?.find((c) => c.id === ref.claimId);
      if (!claim || !demotionInForce(claim)) return false;
      const next = restoreDemotedAlias(doc, ref.claimId, reason, at);
      if (!next || next === doc || !(await save(next))) return false;
      rereads.push(...(claim.demotedAuto?.posts ?? []));
      await recordAutonomyEvent(
        aliasDemotionWithdrawnEvent({
          drone: doc,
          claim,
          actor,
          reason: `${reason} (${doc.name}: "${claim.alias}" is an alias again)`,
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
          actor: actor,
          reason: `${reason} (${doc.name}: ${claim.kind} ${claim.targetSystemId} withdrawn)`,
        }),
      );
      return true;
    }
    if (ref.kind === "relation_demotion") {
      const claim = doc.relations?.find((r) => r.id === ref.claimId);
      const parent = claim && rows.get(claim.targetSystemId)?.doc;
      const next = parent && restoreRelation(doc, parent, ref.claimId, reason, at);
      if (!next || !(await save(next.child))) return false;
      if (next.parent !== parent) await save(next.parent);
      await recordAutonomyEvent(
        relationDemotionWithdrawnEvent({
          child: doc,
          claim,
          actor,
          reason: `${reason} (${doc.name}: "variant of ${parent.name}" is put back)`,
        }),
      );
      return true;
    }
    if (ref.kind === "maker_quote") {
      const link = makerLink(doc, ref.claimId);
      const next = withoutFoundQuote(doc, ref.claimId, reason, at);
      if (!link || !next || !(await save(next))) return false;
      await recordAutonomyEvent(
        makerQuoteWithdrawnEvent({
          drone: doc,
          key: ref.claimId,
          link,
          actor,
          reason: `${reason} (${doc.name}: the quote for ${link.name} as its maker is taken back)`,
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
          actor: actor,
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
          actor: actor,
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
          actor: actor,
          reason: `${reason} (${doc.name} is no longer classed a family)`,
        }),
      );
      return true;
    }
    if (ref.kind === "retire") {
      const next = withdrawRetirement(doc, reason, at);
      if (!next || !(await save(next))) return false;
      await recordAutonomyEvent(
        entryRestoredEvent({
          drone: doc,
          actor: actor,
          actorKind: "system",
          reason: `${reason} (${doc.name} is no longer retired)`,
        }),
      );
      return true;
    }
    if (ref.kind === "flight_profile") {
      const next = withdrawFlightProfile(doc, reason, at);
      if (!next || !(await save(next))) return false;
      await recordAutonomyEvent(
        flightProfileUnappliedEvent({
          drone: doc,
          actor: actor,
          reason: `${reason} (${doc.name} no longer has the ballistic profile)`,
        }),
      );
      return true;
    }
    if (ref.kind === "scope") {
      const next = withdrawScope(doc, reason, at);
      if (!next || !(await save(next))) return false;
      await recordAutonomyEvent(
        scopeUnappliedEvent({
          drone: doc,
          actor: actor,
          reason: `${reason} (${doc.name} is no longer scoped as ${doc.scope})`,
        }),
      );
      return true;
    }
    const auto = doc.originAuto;
    const next = withdrawOriginFill(doc, reason, at);
    if (!auto || !next || !(await save(next))) return false;
    await recordAutonomyEvent({
      action:
        ref.kind === "origin" && ref.recount ? "origin_fill_recounted" : "origin_auto_unapplied",
      actor: actor,
      actorKind: "system",
      targetCollection: "drones",
      targetId: doc.id,
      category: "origin_fill",
      before: {
        origin: auto.origin,
        reports: auto.reports,
        sources: auto.sources,
        ...(auto.against ? { against: auto.against } : {}),
      },
      after: { origin: auto.previous },
      reason: `${reason} (${doc.name}: origin ${auto.origin} withdrawn, ${auto.previous} restored)`,
      reversible: true,
    });
    return true;
  };

  const settle = async () => {
    const stored = [...rows.values()].map((r) => r.doc);
    if (replay.length) await requeueAliasPosts(documents, stored, replay);
    const again = [...new Set(rereads)];
    for (let i = 0; i < again.length; i += MAX_DEMOTION_REREADS)
      await requeueForReanalysis(documents, again.slice(i, i + MAX_DEMOTION_REREADS));
    if (mergesWithdrawn) await settleUndoneMerges(documents);
  };

  return { save, withdraw, settle };
}

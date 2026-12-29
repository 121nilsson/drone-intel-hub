import type { SupportPost } from "@/entities/drone/alias-support";
import { catalogNames } from "@/entities/drone/catalog-names";
import { parseDesignation } from "@/entities/drone/designation";
import {
  autoApproveRelation,
  autoRevokeRelation,
  contradictedRelation,
  demoteRelation,
  markRelationChecked,
  mayAutoRelate,
  relationDemotionLapsed,
  relationReapplyCheck,
  restoreRelation,
  settleRelationOverruled,
  untiedReason,
  untiedRelation,
  variantClaim,
} from "@/entities/drone/relation-auto";
import {
  namedTogether,
  relationGate,
  relationSupport,
  type RelationSupport,
} from "@/entities/drone/relation-support";
import { cooldownOver } from "@/entities/drone/reapply";
import { tensionQueue, tensionScores } from "@/entities/drone/tension";
import type { Drone, RelationAutoDecision, SystemRelationClaim } from "@/entities/drone/types";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { catalogueOf, storedEntry } from "@/shared/infra/catalog-view";
import { tallyBy, trustState } from "@/shared/infra/ingest/earned-trust";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

/**
 * The identity loop for variant relations: "X is a variant of Y" becomes a verified relation when
 * the archive states it (entities/drone/relation-support.ts), and is taken back when it stops
 * doing so. The same four things as for aliases (alias-promotion.server.ts): a switch
 * (`identity_autoapply`), a deterministic gate that reads the reports, a marker with what it rested
 * on plus a ledger event and a way back, and a per-run cap with earned trust.
 *
 * Where candidates come from: the pairs a system review proposed (`identityReview.relations`) and
 * relation claims already waiting as candidates, then the entries whose name reads as a numbered
 * model of another entry's bare base (LOCUST X3 under LOCUST; entities/drone/designation.ts). The
 * parse only picks the pair: the archive must still state it. A pair the gate turns down is stored as a
 * candidate with the time it was looked at, so it shows to an analyst and is not re-read at once.
 *
 * A stored relation nobody decided on goes back to being a candidate when the catalogue's own links
 * contradict it, when the two are numbered models of one series, when it stood on an alias since
 * taken back (relation-auto.ts `contradictedRelation`), or when neither name nor maker ties the two
 * and the reports do not name them together (`untiedReason`), under a cap and ledger kinds of its own.
 * It is put back when its reason is gone, by the nightly breaker, or by an analyst on
 * the Ledger row or the dossier, and is not returned a second time.
 *
 * Only `variant_of` is applied here. Merges, splits, family classes and origin have loops of
 * their own (merge-, split- and family-promotion.server.ts, and the catalogue repair).
 */

export const MAX_RELATIONS_PER_RUN = 10;
export const MAX_RELATION_CHECKS_PER_RUN = 20;
export const RELATION_RECHECK_MS = 24 * 3_600_000;
export const POSTS_PER_RELATION = 300;
export const RELATION_AUTO_CATEGORY = "relation:auto";
/** The most stored relations returned to candidate in one run; the cap starts at 1. */
export const MAX_RELATION_DEMOTIONS_PER_RUN = 3;
/** The actor of a return, so its cap is read from its own events and not the approvals'. */
export const RELATION_DEMOTION_ACTOR = "identity:relation-demotion";
export const RELATION_DEMOTION_CATEGORY = "relation:demotion";

export interface RelationPromotionReport {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  revoked: string[];
  /** Stored relations returned to candidate, and returns taken back. */
  demoted: string[];
  demotionsWithdrawn: string[];
  /** What the independence counting knew this run (echo networks, or why it ran on attribution alone). */
  independence?: string;
}

const skipped = (reason: string): RelationPromotionReport => ({
  ran: false,
  reason,
  checked: 0,
  applied: [],
  revoked: [],
  demoted: [],
  demotionsWithdrawn: [],
});

const olderThan = (at: string | undefined, now: number) =>
  !at || Number.isNaN(Date.parse(at)) || now - Date.parse(at) >= RELATION_RECHECK_MS;

/** Analyst answers on what the system approved: agree when the analyst confirmed it. */
export function relationAutoTrust(drones: readonly Drone[]) {
  const claims = drones.flatMap((d) => d.relations ?? []);
  const tally = tallyBy(claims, (c) =>
    c.auto && c.review
      ? { category: RELATION_AUTO_CATEGORY, agreed: c.review.verdict === "confirmed" }
      : null,
  ).get(RELATION_AUTO_CATEGORY) ?? { agreed: 0, disagreed: 0 };
  return { ...tally, state: trustState(tally) };
}

interface Pair {
  child: Drone;
  parent: Drone;
  quote?: string;
  postId?: string;
}

/** The pairs worth reading the archive for, each once, child first. */
export function relationCandidates(catalog: readonly Drone[]): Pair[] {
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const seen = new Set<string>();
  const out: Pair[] = [];
  const add = (
    child: Drone | undefined,
    parent: Drone | undefined,
    quote?: string,
    postId?: string,
  ) => {
    if (!child || !parent || child.id === parent.id) return;
    const key = `${child.id}>${parent.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ child, parent, ...(quote ? { quote } : {}), ...(postId ? { postId } : {}) });
  };
  for (const d of catalog) {
    for (const r of d.identityReview?.relations ?? []) {
      const other = r.otherId ? byId.get(r.otherId) : undefined;
      if (r.kind === "variant_of") add(d, other, r.quote, r.postId);
      else if (r.kind === "family_of") add(other, d, r.quote, r.postId);
    }
    for (const c of d.relations ?? [])
      if (
        c.kind === "variant_of" &&
        c.status === "candidate" &&
        !c.review &&
        (!c.auto || c.auto.revokedAt)
      )
        add(d, byId.get(c.targetSystemId));
  }
  const live = catalog.filter((d) => !d.mergedInto);
  const parsed = live.map((d) => [d, parseDesignation(d.name)] as const);
  const bases = new Map<string, Drone[]>();
  for (const [d, p] of parsed)
    if (p.base && !p.model && !p.block) bases.set(p.base, [...(bases.get(p.base) ?? []), d]);
  for (const [d, p] of parsed)
    if (p.base && (p.model || p.block))
      for (const parent of bases.get(p.base) ?? []) add(d, parent);
  return out;
}

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

/** The ledger event for a relation taken back: the loop's own recheck and the invariants' share it. */
export function relationUnappliedEvent(args: {
  child: Drone;
  claim: SystemRelationClaim;
  actor: string;
  reason: string;
  support?: RelationSupport;
}): EventInput {
  const { child, claim, actor, reason, support } = args;
  return {
    action: "relation_auto_unapplied",
    actor,
    actorKind: "system",
    targetCollection: "drones",
    targetId: `${child.id}/${claim.id}`,
    category: RELATION_AUTO_CATEGORY,
    before: { status: "verified", parent: claim.targetSystemId, auto: claim.auto },
    after: { status: "candidate", ...(support ? { support } : {}) },
    reason,
    reversible: true,
  };
}

/** The ledger event for a returned relation put back: the loop, the breaker and an analyst share it. */
export function relationDemotionWithdrawnEvent(args: {
  child: Drone;
  claim: SystemRelationClaim;
  actor: string;
  actorKind?: "system" | "analyst";
  reason: string;
}): EventInput {
  const { child, claim, actor, reason } = args;
  return {
    action: "relation_demotion_withdrawn",
    actor,
    actorKind: args.actorKind ?? "system",
    targetCollection: "drones",
    targetId: `${child.id}/${claim.id}`,
    category: RELATION_DEMOTION_CATEGORY,
    before: { status: "candidate", parent: claim.targetSystemId, demoted: claim.demotedAuto },
    after: { status: "verified" },
    reason,
    reversible: true,
  };
}

function decision(support: RelationSupport, at: string): RelationAutoDecision {
  return {
    at,
    reports: support.reports,
    sources: support.sources,
    conflictSources: support.conflictSources,
    quotes: support.quotes,
  };
}

export async function runRelationPromotion(
  opts: { now?: Date; maxApply?: number; maxChecks?: number; maxDemote?: number } = {},
): Promise<RelationPromotionReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_autoapply")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const maxApply =
    opts.maxApply ??
    (await readLoopCap("identity:relations", ["relation_auto_applied"], MAX_RELATIONS_PER_RUN, now))
      .cap;
  const maxChecks = opts.maxChecks ?? MAX_RELATION_CHECKS_PER_RUN;

  const documents = await services.backend.documents();
  const drones = new LocalDroneRepository();
  await drones.attach(documents);
  const independence = await loadIndependence(documents, now);
  const failures: string[] = [];
  const off = drones.onStorageError((m) => failures.push(m));
  const report: RelationPromotionReport = {
    get independence() {
      return independence.note;
    },
    ran: true,
    reason: "ok",
    checked: 0,
    applied: [],
    revoked: [],
    demoted: [],
    demotionsWithdrawn: [],
  };
  const events: EventInput[] = [];
  const demotionEvents: EventInput[] = [];
  try {
    const catalog = drones.list();
    const trust = relationAutoTrust(catalog);
    // Names and rivals are read from the merge groups: a merged entry is not a rival of its keeper.
    const view = catalogueOf(drones);
    const inGroup = (d: Drone, id: string) => d.id === id || (d.viewOf?.includes(id) ?? false);
    const groupOf = (id: string) => view.find((d) => inGroup(d, id));

    const postsNaming = async (child: Drone) => {
      const seen = new Map<string, SupportPost>();
      for (const name of catalogNames(groupOf(child.id) ?? child).slice(0, 3))
        for (const r of await services.verification.postsMentioning(name, POSTS_PER_RELATION))
          seen.set(r.id, {
            id: r.id,
            outlet: r.sourceName ?? "",
            text: r.text,
            ...(r.contentHash ? { contentHash: r.contentHash } : {}),
            ...(r.photos?.length ? { photos: r.photos } : {}),
            ...(r.publishedAt ? { publishedAt: r.publishedAt } : {}),
            ...(r.injectionSuspect ? { injectionFlagged: true } : {}),
            ...(r.injectionCleared ? { injectionCleared: true } : {}),
          });
      return [...seen.values()];
    };
    const supportFor = async (child: Drone, parent: Drone) => {
      const others = view.filter((d) => !inGroup(d, child.id) && !inGroup(d, parent.id));
      const support = relationSupport(
        child,
        parent,
        others,
        await postsNaming(child),
        independence.ctx,
      );
      return { support, gate: relationGate(support) };
    };
    /** What the reports say of a pair nothing else ties, asked once a day and within the run's checks. */
    const namedNow = async (child: Drone, parent: Drone, claim: SystemRelationClaim) => {
      if (report.checked >= maxChecks || !olderThan(claim.autoCheckedAt, now.getTime()))
        return undefined;
      report.checked++;
      return namedTogether(
        groupOf(child.id) ?? child,
        groupOf(parent.id) ?? parent,
        await postsNaming(child),
        independence.ctx,
      );
    };

    // 1. Withdraw what no longer holds, first, so a withdrawal is never starved by approvals.
    for (const child of catalog) {
      for (const claim of child.relations ?? []) {
        if (report.checked >= maxChecks) break;
        if (
          claim.kind !== "variant_of" ||
          !claim.auto ||
          claim.auto.revokedAt ||
          claim.review ||
          claim.status !== "verified" ||
          !olderThan(claim.auto.checkedAt ?? claim.auto.at, now.getTime())
        )
          continue;
        const parent = storedEntry(drones, claim.targetSystemId);
        if (!parent) continue;
        report.checked++;
        const { support, gate } = await supportFor(child, parent);
        const current = drones.get(child.id) ?? child;
        if (gate.pass) {
          const kept = markRelationChecked(current, claim.id, at);
          if (kept) drones.upsert(kept);
          continue;
        }
        const reason = gate.reasons.join("; ");
        const next = autoRevokeRelation(current, claim.id, reason, at, support.sources);
        if (!next) continue;
        drones.upsert(next);
        report.revoked.push(`${child.id}/${claim.id}`);
        events.push(
          relationUnappliedEvent({
            child,
            claim,
            actor: "identity:aliases",
            reason: `${child.name} as a variant of ${parent.name} no longer holds - ${reason}`,
            support,
          }),
        );
      }
    }

    // 1b. Stored relations the catalogue's own links contradict. First the returns in force: an
    // analyst's confirmation is recorded, and one whose reason is gone is put back.
    const write = (next: { child: Drone; parent: Drone }) => {
      drones.upsert(next.child);
      if (next.parent !== drones.get(next.parent.id)) drones.upsert(next.parent);
    };
    for (const { id } of catalog)
      for (const claim of drones.get(id)?.relations ?? []) {
        if (!claim.demotedAuto || claim.demotedAuto.revokedAt) continue;
        const child = drones.get(id)!;
        const parent = drones.get(claim.targetSystemId);
        const name = parent?.name ?? claim.targetSystemId;
        let event: EventInput;
        if (claim.review?.verdict === "confirmed") {
          drones.upsert(settleRelationOverruled(child, claim.id, at));
          event = relationDemotionWithdrawnEvent({
            child,
            claim,
            actor: "analyst",
            actorKind: "analyst",
            reason: `${child.name}: an analyst confirmed "variant of ${name}", which the system had returned to candidate; it is not returned again`,
          });
        } else {
          if (!parent) continue;
          const together = claim.demotedAuto.together !== undefined;
          const named = together ? await namedNow(child, parent, claim) : undefined;
          if (!relationDemotionLapsed(child, claim, drones.list(), named)) continue;
          const why = together
            ? "a name, a maker or the reports tie the two now"
            : "nothing in the catalogue contradicts it any more";
          const back = restoreRelation(child, parent, claim.id, why, at);
          if (!back) continue;
          write(back);
          event = relationDemotionWithdrawnEvent({
            child,
            claim,
            actor: RELATION_DEMOTION_ACTOR,
            reason: `${child.name}: "variant of ${name}" is put back - ${why}`,
          });
        }
        report.demotionsWithdrawn.push(`${id}/${claim.id}`);
        demotionEvents.push(event);
      }
    const contradicted = catalog.flatMap(({ id }) =>
      (drones.get(id)?.relations ?? [])
        .filter((claim) => contradictedRelation(drones.get(id)!, claim, catalog))
        .map((claim) => ({ id, claimId: claim.id })),
    );
    const untied = catalog.flatMap(({ id }) =>
      (drones.get(id)?.relations ?? [])
        .filter(
          (claim) =>
            olderThan(claim.autoCheckedAt, now.getTime()) &&
            untiedRelation(drones.get(id)!, claim, catalog),
        )
        .map((claim) => ({ id, claimId: claim.id })),
    );
    const doubted = [...contradicted, ...untied];
    const maxDemote = !doubted.length
      ? 0
      : (opts.maxDemote ??
        (
          await readLoopCap(
            RELATION_DEMOTION_ACTOR,
            ["relation_auto_demoted"],
            MAX_RELATION_DEMOTIONS_PER_RUN,
            now,
          )
        ).cap);
    for (const { id, claimId } of doubted) {
      if (report.demoted.length >= maxDemote) break;
      // Asked again: returning one of two relations that contradict each other settles the other.
      const child = drones.get(id)!;
      const claim = child.relations?.find((r) => r.id === claimId);
      const parent = claim && drones.get(claim.targetSystemId);
      if (!claim || !parent) continue;
      let why: { reason: string; ownParentId?: string; together?: number } | undefined =
        contradictedRelation(child, claim, drones.list());
      if (!why && untiedRelation(child, claim, drones.list())) {
        const named = await namedNow(child, parent, claim);
        if (!named) continue;
        const reason = untiedReason(child, parent, named);
        if (reason) why = { reason, together: named.both };
        else {
          // Asked again tomorrow, not every hour.
          const relations = child.relations!.map((r) =>
            r.id === claimId ? { ...r, autoCheckedAt: at } : r,
          );
          drones.upsert({ ...child, relations });
        }
      }
      if (!why) continue;
      const next = demoteRelation(child, parent, claim, why, at);
      write(next);
      const target = `${id}/${claimId}`;
      report.demoted.push(target);
      demotionEvents.push({
        action: "relation_auto_demoted",
        actor: RELATION_DEMOTION_ACTOR,
        actorKind: "system",
        targetCollection: "drones",
        targetId: target,
        category: RELATION_DEMOTION_CATEGORY,
        before: {
          status: "verified",
          parent: parent.id,
          variantOfId: child.variantOfId ?? null,
          listedByParent: next.parent !== parent,
        },
        after: {
          status: "candidate",
          variantOfId: next.child.variantOfId ?? null,
          listedByParent: false,
        },
        reason: `${child.name}: the stored link "variant of ${parent.name}" is a candidate again - ${why.reason}`,
        confidence: null,
        reversible: true,
      });
    }

    // 2. Approve what the archive states, unless analysts distrust the kind.
    if (trust.state === "distrusted")
      report.reason = "analysts distrust automatic relations: approving paused";
    else {
      // Children where the catalogue disagrees with itself most are read first (tension.ts); the
      // sort is stable, so the candidates' own order breaks ties.
      const tension = tensionScores(tensionQueue(catalog, view));
      const pairs = relationCandidates(catalog)
        .sort((x, y) => (tension.get(y.child.id) ?? 0) - (tension.get(x.child.id) ?? 0))
        .filter(({ child, parent }) => {
          if (!mayAutoRelate(child, parent, catalog)) return false;
          const past = variantClaim(child, parent.id);
          // A withdrawn relation waits out its cool-down before the archive is read for it again.
          if (past?.auto?.revokedAt && !cooldownOver(past.auto, now.getTime())) return false;
          return olderThan(past?.autoCheckedAt, now.getTime());
        });
      for (const { child, parent, quote, postId } of pairs) {
        if (report.checked >= maxChecks || report.applied.length >= maxApply) break;
        report.checked++;
        const { support, gate } = await supportFor(child, parent);
        const current = drones.get(child.id) ?? child;
        const past = variantClaim(current, parent.id);
        const again = past?.auto?.revokedAt
          ? relationReapplyCheck(past, support.sources, at)
          : undefined;
        if (!gate.pass || (again && !again.ok)) {
          // Kept as a candidate with the review's own quote, so an analyst can see it and the loop
          // does not read the same pair again for a day.
          const existing = variantClaim(current, parent.id);
          if (existing?.review || existing?.status === "rejected") continue;
          const note = {
            ...(existing ?? {
              id: `rel-${parent.id}-variant_of`,
              targetSystemId: parent.id,
              kind: "variant_of" as const,
              status: "candidate" as const,
              date: at,
              source: "AI review",
              ...(postId ? { sourceId: postId } : {}),
              ...(quote ? { evidence: quote } : {}),
            }),
            autoCheckedAt: at,
          };
          drones.upsert({
            ...current,
            relations: [...(current.relations ?? []).filter((r) => r !== existing), note],
            updatedAt: current.updatedAt,
          });
          continue;
        }
        const next = autoApproveRelation(current, parent, catalog, decision(support, at), at);
        if (!next) continue;
        const flaps = variantClaim(next, parent.id)?.auto?.flaps;
        drones.upsert(next);
        const id = `${child.id}/rel-${parent.id}-variant_of`;
        report.applied.push(id);
        events.push({
          action: "relation_auto_applied",
          actor: "identity:aliases",
          actorKind: "system",
          targetCollection: "drones",
          targetId: id,
          category: RELATION_AUTO_CATEGORY,
          before: { status: "candidate", parent: parent.id },
          after: { status: "verified", support, ...(again ? { reapplied: true, flaps } : {}) },
          reason: `${child.name} is a variant of ${parent.name}: stated by ${support.sources} independent sources, contradicted by none`,
          confidence: null,
          reversible: true,
        });
      }
    }

    await drones.flush();
    if (failures.length) {
      report.ran = false;
      report.reason = `${failures.length} write(s) failed: ${failures.slice(0, 3).join("; ")}`;
      // A return that did land is recorded all the same: its marker keeps the rule from acting on
      // the relation twice, so no later run would write the event.
      const stored = new Map(
        ((await documents.load("drones")) ?? []).map((r) => [r.doc.id, r.doc]),
      );
      for (const e of demotionEvents) {
        const [id, claimId] = [
          e.targetId.slice(0, e.targetId.lastIndexOf("/")),
          e.targetId.slice(e.targetId.lastIndexOf("/") + 1),
        ];
        const marker = stored.get(id)?.relations?.find((r) => r.id === claimId)?.demotedAuto;
        if ((e.action === "relation_auto_demoted" ? marker?.at : marker?.revokedAt) === at)
          await recordAutonomyEvent(e);
      }
      return report;
    }
    for (const e of [...demotionEvents, ...events]) await recordAutonomyEvent(e);
    return report;
  } finally {
    off();
  }
}

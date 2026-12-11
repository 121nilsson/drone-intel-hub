import {
  aliasView,
  autoApproveAlias,
  aliasReapplyCheck,
  autoRevokeAlias,
  markAliasChecked,
  returnAlias,
  setAsideAlias,
} from "@/entities/drone/alias-claims";
import {
  aliasNameIndex,
  aliasStanding,
  isAliasCandidate,
  isSetAside,
  returnReason,
  setAsideMarker,
} from "@/entities/drone/alias-standing";
import {
  aliasGate,
  aliasSupport,
  type AliasSupport,
  type SupportPost,
} from "@/entities/drone/alias-support";
import { catalogNames } from "@/entities/drone/catalog-names";
import { aliasReplayTargets } from "@/entities/drone/claim-lineage";
import { cooldownOver } from "@/entities/drone/reapply";
import type { AliasAutoDecision, AliasClaim, Drone } from "@/entities/drone/types";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { requeueForReanalysis } from "@/shared/infra/evaluation/rule-sandbox-replay.server";
import { tallyBy, trustState } from "@/shared/infra/ingest/earned-trust";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

/**
 * The identity loop for aliases: a candidate alias becomes verified when the archive ties it to the
 * entry (entities/drone/alias-support.ts), and is taken back when it stops doing so.
 *
 * What makes it safe to run without an analyst:
 * - the decision is deterministic and reads the reports, not a model's suggestion: two independent
 *   sources must state the equivalence, none may tie the alias to another system;
 * - it is reversible: the claim keeps what it rested on (`auto`), taking it back replays the posts
 *   whose claims arrived through the alias (lineage), and every apply or withdrawal is a ledger
 *   event;
 * - it is bounded: a few applies per run, a recheck at most once a day;
 * - the analyst outranks it: a verdict is never overwritten, and when analysts reject enough of
 *   what it approved the kind is distrusted and it stops approving (earned-trust.ts).
 */

/**
 * The most aliases the loop may approve in one run. The cap it actually gets starts at 1 and grows
 * with the approvals that survived a daily recheck (autonomy/loop-cap.ts), so a backlog is worked
 * through over days, not at once.
 */
export const MAX_APPLY_PER_RUN = 10;
/** Candidates or approvals it looks at in one run. */
export const MAX_CHECKS_PER_RUN = 30;
/** How long a check stands before the claim is looked at again. */
export const RECHECK_MS = 24 * 3_600_000;
/** Posts read per alias. */
export const POSTS_PER_ALIAS = 300;
/** The category analysts' answers on approved aliases are counted under. */
export const ALIAS_AUTO_CATEGORY = "alias:auto";

export interface AliasPromotionReport {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  revoked: string[];
  /** Posts handed back for re-analysis after a withdrawal. */
  requeued: number;
  /** Candidates set aside this run by the `alias_drain` rules (alias-standing.ts), as `drone/claim`. */
  setAside: string[];
  /** Set-aside claims that came back on their own this run (a later report, or the reason stopped holding). */
  returned: string[];
  /** What the independence counting knew this run (echo networks, or why it ran on attribution alone). */
  independence?: string;
}

const skipped = (reason: string): AliasPromotionReport => ({
  ran: false,
  reason,
  checked: 0,
  applied: [],
  revoked: [],
  requeued: 0,
  setAside: [],
  returned: [],
});

/** The category the set-aside event is written under. */
export const ALIAS_DRAIN_CATEGORY = "alias:set-aside";

const olderThan = (at: string | undefined, now: number) =>
  !at || now - Date.parse(at) >= RECHECK_MS || Number.isNaN(Date.parse(at));

/** Analyst answers on what the system approved: agree when the analyst confirmed it. */
export function aliasAutoTrust(drones: readonly Drone[]) {
  const claims = drones.flatMap((d) => d.aliasClaims ?? []);
  const tally = tallyBy(claims, (c) =>
    c.auto && c.review
      ? { category: ALIAS_AUTO_CATEGORY, agreed: c.review.verdict === "confirmed" }
      : null,
  ).get(ALIAS_AUTO_CATEGORY) ?? { agreed: 0, disagreed: 0 };
  return { ...tally, state: trustState(tally) };
}

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

/** The ledger event for an alias approval taken back: the loop's own recheck and the invariants' share it. */
export function aliasUnappliedEvent(args: {
  drone: Drone;
  claim: AliasClaim;
  actor: string;
  /** The ledger reason, in full. */
  reason: string;
  support?: AliasSupport;
}): EventInput {
  const { drone, claim, actor, reason, support } = args;
  return {
    action: "alias_auto_unapplied",
    actor,
    actorKind: "system",
    targetCollection: "drones",
    targetId: `${drone.id}/${claim.id}`,
    category: ALIAS_AUTO_CATEGORY,
    before: { status: "verified", alias: claim.alias, auto: claim.auto },
    after: { status: "candidate", ...(support ? { support } : {}) },
    reason,
    reversible: true,
  };
}

/**
 * A withdrawn alias must not leave its claims filed under the entry: the posts they came from are
 * handed back for reading again. `drones` are the stored entries after the withdrawals.
 */
export async function requeueAliasPosts(
  documents: ServerDocumentStore,
  drones: readonly Drone[],
  withdrawn: readonly { droneId: string; alias: string }[],
): Promise<number> {
  if (!withdrawn.length) return 0;
  const ids = withdrawn.flatMap(
    ({ droneId, alias }) => aliasReplayTargets(drones, droneId, [alias]).dispatchIds,
  );
  const { requeued } = await requeueForReanalysis(documents, [...new Set(ids)].slice(0, 200));
  return requeued.length;
}

function decision(
  support: AliasSupport,
  at: string,
  previous?: AliasAutoDecision,
): AliasAutoDecision {
  return {
    at: previous?.at ?? at,
    reports: support.reports,
    equivalenceSources: support.equivalenceSources,
    rivalSources: support.rivalSources,
    quotes: support.quotes,
    ...(previous ? { checkedAt: at } : {}),
  };
}

export async function runAliasPromotion(
  opts: { now?: Date; maxApply?: number; maxChecks?: number } = {},
): Promise<AliasPromotionReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_autoapply")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const maxApply =
    opts.maxApply ??
    (await readLoopCap("identity:aliases", ["alias_auto_applied"], MAX_APPLY_PER_RUN, now)).cap;
  const maxChecks = opts.maxChecks ?? MAX_CHECKS_PER_RUN;

  const documents = await services.backend.documents();
  const drones = new LocalDroneRepository();
  await drones.attach(documents);
  const failures: string[] = [];
  const off = drones.onStorageError((message) => failures.push(message));

  const independence = await loadIndependence(documents, now);
  const report: AliasPromotionReport = {
    get independence() {
      return independence.note;
    },
    ran: true,
    reason: "ok",
    checked: 0,
    applied: [],
    revoked: [],
    requeued: 0,
    setAside: [],
    returned: [],
  };
  const events: Parameters<typeof recordAutonomyEvent>[0][] = [];
  const revokedTargets: { droneId: string; alias: string }[] = [];
  const drain = autonomySwitchEnabled("alias_drain");
  const returnedNow: { droneId: string; claim: AliasClaim; by: "support" | "standing" }[] = [];
  const setAsideNow: { droneId: string; claim: AliasClaim; standing: string; reason: string }[] =
    [];
  try {
    const catalog = drones.list();
    const trust = aliasAutoTrust(catalog);
    // Rivals and own names are read from the merge groups: a merged entry is not its keeper's rival.
    const view = catalogueOf(drones);
    const groupOf = (id: string) => view.find((d) => d.id === id || d.viewOf?.includes(id));

    const supportFor = async (drone: Drone, claim: AliasClaim) => {
      const rows = await services.verification.postsMentioning(claim.alias, POSTS_PER_ALIAS);
      const posts: SupportPost[] = rows.map((r) => ({
        id: r.id,
        outlet: r.sourceName ?? "",
        text: r.text,
        ...(r.contentHash ? { contentHash: r.contentHash } : {}),
        ...(r.photos?.length ? { photos: r.photos } : {}),
        ...(r.publishedAt ? { publishedAt: r.publishedAt } : {}),
        ...(r.injectionSuspect ? { injectionFlagged: true } : {}),
        ...(r.injectionCleared ? { injectionCleared: true } : {}),
      }));
      const self = groupOf(drone.id) ?? drone;
      const own = [...new Set([...catalogNames(self), ...aliasView(self)])].filter(
        (n) => n.toLowerCase() !== claim.alias.toLowerCase(),
      );
      const others = view.filter((d) => d !== self && d.id !== drone.id);
      const support = aliasSupport(claim.alias, own, others, posts, independence.ctx);
      return { support, gate: aliasGate(claim, drone, support) };
    };

    // 1. Withdraw what no longer holds. Done first, so a withdrawal is never starved by approvals.
    for (const drone of catalog) {
      for (const claim of drone.aliasClaims ?? []) {
        if (report.checked >= maxChecks) break;
        if (!claim.auto || claim.auto.revokedAt || claim.review || claim.status !== "verified")
          continue;
        if (!olderThan(claim.auto.checkedAt ?? claim.auto.at, now.getTime())) continue;
        report.checked++;
        const { support, gate } = await supportFor(drone, claim);
        const current = drones.get(drone.id) ?? drone;
        if (gate.pass) {
          const kept = { ...claim.auto, checkedAt: at };
          const next = {
            ...current,
            aliasClaims: (current.aliasClaims ?? []).map((c) =>
              c.id === claim.id ? { ...c, auto: kept } : c,
            ),
          };
          drones.upsert(next);
          continue;
        }
        const reason = gate.reasons.join("; ");
        const next = autoRevokeAlias(current, claim.id, reason, at, support.equivalenceSources);
        if (!next || next === current) continue;
        drones.upsert(next);
        report.revoked.push(`${drone.id}/${claim.id}`);
        revokedTargets.push({ droneId: drone.id, alias: claim.alias });
        events.push(
          aliasUnappliedEvent({
            drone,
            claim,
            actor: "identity:aliases",
            reason: `${drone.name}: "${claim.alias}" no longer holds - ${reason}`,
            support,
          }),
        );
      }
    }

    // 2. Approve what the archive supports, unless analysts distrust the kind.
    const mayApprove = trust.state !== "distrusted";
    if (!mayApprove) report.reason = "analysts distrust automatic aliases: approving paused";
    const candidates = mayApprove
      ? catalog.flatMap((drone) =>
          (drone.aliasClaims ?? [])
            .filter(
              (c) =>
                c.status === "candidate" &&
                !c.review &&
                // A withdrawn claim is a candidate again once its cool-down has passed; the
                // re-apply rule (reapply.ts) then decides on what the reports say now.
                (!c.auto || (!!c.auto.revokedAt && cooldownOver(c.auto, now.getTime()))) &&
                !c.conflictWithDroneIds?.length &&
                olderThan(c.autoCheckedAt, now.getTime()),
            )
            .map((claim) => ({ drone, claim })),
        )
      : [];
    candidates.sort((a, b) =>
      (a.claim.autoCheckedAt ?? "").localeCompare(b.claim.autoCheckedAt ?? ""),
    );
    for (const { drone, claim } of candidates) {
      if (report.checked >= maxChecks || report.applied.length >= maxApply) break;
      report.checked++;
      const { support, gate } = await supportFor(drone, claim);
      const current = drones.get(drone.id) ?? drone;
      const again = claim.auto?.revokedAt
        ? aliasReapplyCheck(claim, support.equivalenceSources, at)
        : undefined;
      if (!gate.pass || (again && !again.ok)) {
        let marked = markAliasChecked(current, claim.id, at, support);
        // A set-aside claim comes back when a later report brings more independent sources than
        // it had when it was set aside. Only the drain rules return, so off returns nothing.
        if (marked && drain && returnReason(claim, undefined, support) === "support") {
          marked = returnAlias(marked, claim.id, "support", at) ?? marked;
          returnedNow.push({ droneId: drone.id, claim, by: "support" });
          report.returned.push(`${drone.id}/${claim.id}`);
        }
        if (marked && marked !== current) drones.upsert(marked);
        continue;
      }
      const next = autoApproveAlias(current, claim.id, decision(support, at), at);
      if (!next || next === current) continue;
      const flaps = next.aliasClaims?.find((c) => c.id === claim.id)?.auto?.flaps;
      drones.upsert(next);
      report.applied.push(`${drone.id}/${claim.id}`);
      events.push({
        action: "alias_auto_applied",
        actor: "identity:aliases",
        actorKind: "system",
        targetCollection: "drones",
        targetId: `${drone.id}/${claim.id}`,
        category: ALIAS_AUTO_CATEGORY,
        before: { status: "candidate", alias: claim.alias },
        after: { status: "verified", support, ...(again ? { reapplied: true, flaps } : {}) },
        reason: support.shortFormOf
          ? `${drone.name}: "${claim.alias}" is a short form of "${support.shortFormOf}", used beside it by ${support.equivalenceSources} independent sources, and no other system carries the name`
          : `${drone.name}: "${claim.alias}" tied to it by ${support.equivalenceSources} independent sources, to no other system`,
        confidence: null,
        reversible: true,
      });
    }

    // 2b. Candidates that cannot resolve on their own stop waiting for a person: the standings
    // (alias-standing.ts, the same function the dossier shows) say which, and when. Nothing here
    // approves anything, and a claim an analyst ruled on is never touched.
    if (drain) {
      const nowMs = now.getTime();
      const latest = catalogueOf(drones);
      const index = aliasNameIndex(latest);
      const groupOf2 = (id: string) => latest.find((d) => d.id === id || d.viewOf?.includes(id));
      for (const stored of drones.list()) {
        for (const claim of stored.aliasClaims ?? []) {
          if (!isAliasCandidate(claim)) continue;
          const group = groupOf2(stored.id) ?? stored;
          const standing = aliasStanding(claim, group, index, { now: nowMs });
          const current = drones.get(stored.id) ?? stored;
          if (isSetAside(claim)) {
            if (returnReason(claim, standing) !== "standing") continue;
            const next = returnAlias(current, claim.id, "standing", at);
            if (!next || next === current) continue;
            drones.upsert(next);
            returnedNow.push({ droneId: stored.id, claim, by: "standing" });
            report.returned.push(`${stored.id}/${claim.id}`);
            continue;
          }
          const marker = setAsideMarker(claim, standing, nowMs);
          if (!marker) continue;
          const next = setAsideAlias(current, claim.id, marker, at);
          if (!next || next === current) continue;
          drones.upsert(next);
          setAsideNow.push({
            droneId: stored.id,
            claim,
            standing: marker.standing,
            reason: marker.reason,
          });
          report.setAside.push(`${stored.id}/${claim.id}`);
        }
      }
      if (setAsideNow.length || returnedNow.length) {
        const count = <T>(items: readonly T[], key: (t: T) => string) => {
          const out: Record<string, number> = {};
          for (const i of items) out[key(i)] = (out[key(i)] ?? 0) + 1;
          return out;
        };
        const parts = [
          setAsideNow.length ? `${setAsideNow.length} candidate alias(es) set aside` : "",
          returnedNow.length ? `${returnedNow.length} returned` : "",
        ].filter(Boolean);
        events.push({
          action: "alias_set_aside",
          actor: "identity:aliases",
          actorKind: "system",
          targetCollection: "drones",
          targetId: "aliases",
          category: ALIAS_DRAIN_CATEGORY,
          after: {
            setAside: setAsideNow.length,
            byStanding: count(setAsideNow, (s) => s.standing),
            returned: returnedNow.length,
            returnedBy: count(returnedNow, (r) => r.by),
            sample: setAsideNow.slice(0, 25).map((s) => ({
              droneId: s.droneId,
              claimId: s.claim.id,
              alias: s.claim.alias,
              standing: s.standing,
              reason: s.reason,
            })),
          },
          reason: `Alias candidates: ${parts.join(", ")}`,
          reversible: true,
        });
      }
    }

    // The writes are queued by the repository; nothing is recorded until they have landed.
    await drones.flush();
    if (failures.length) {
      report.ran = false;
      report.reason = `${failures.length} write(s) failed: ${failures.slice(0, 3).join("; ")}`;
      return report;
    }
    for (const e of events) await recordAutonomyEvent(e);

    // 3. A withdrawn alias must not leave its claims filed under the entry: read those posts again.
    report.requeued = await requeueAliasPosts(documents, drones.list(), revokedTargets);
    return report;
  } finally {
    off();
  }
}

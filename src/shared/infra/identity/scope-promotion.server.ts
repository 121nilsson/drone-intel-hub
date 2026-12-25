import type { SupportPost } from "@/entities/drone/alias-support";
import { catalogueView } from "@/entities/drone/identity-group";
import { cooldownMs } from "@/entities/drone/reapply";
import {
  lastReportedAt,
  SCOPE_AUTO_CATEGORY,
  scopeAutoInForce,
  scopeGate,
  scopeNames,
  scopeUse,
  withdrawScope,
  withScope,
  type ScopeUse,
} from "@/entities/drone/scope-class";
import type { Drone } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";
import { DocumentConflictError } from "@/shared/contracts/store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The identity loop for scope: an entry is an unmanned system, a counter-UAS system or something
 * else when independent sources describe it so, with a descriptor bound to its name
 * (entities/drone/scope-class.ts); the class is withdrawn when that stops holding.
 *
 * Why it may run without an analyst: the gate is deterministic and reads the reports, never a
 * model; the class files nothing, so its withdrawal only clears it, and the marker on the entry
 * keeps what it rested on; every class and withdrawal is a ledger event; the cap comes from the
 * loop's own ledger and starts at 1; and an analyst who sets or clears the scope owns it from then
 * on (`scopeReview`).
 */

export const MAX_SCOPES_PER_RUN = 40;
export const MAX_SCOPE_LOOKS_PER_RUN = 60;
export const SCOPE_RECHECK_MS = 7 * 24 * 3_600_000;
export const POSTS_PER_SCOPE = 300;
export const SCOPE_ACTOR = "identity:scope";

export interface ScopePromotionReport {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  /** What the independence counting knew this run (echo networks, or why it ran on attribution alone). */
  independence?: string;
}

const skipped = (reason: string): ScopePromotionReport => ({
  ran: false,
  reason,
  checked: 0,
  applied: [],
  withdrawn: [],
});

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

/** The ledger event for a scope taken back. Shared with the invariants' breaker. */
export function scopeUnappliedEvent(args: {
  drone: Drone;
  actor: string;
  reason: string;
}): EventInput {
  const auto = args.drone.scopeAuto;
  return {
    action: "scope_auto_unapplied",
    actor: args.actor,
    actorKind: "system",
    targetCollection: "drones",
    targetId: args.drone.id,
    category: SCOPE_AUTO_CATEGORY,
    before: { scope: args.drone.scope ?? null, sources: auto?.sources, counts: auto?.counts },
    after: { scope: null },
    reason: args.reason,
    reversible: true,
  };
}

const olderThan = (at: string | undefined, now: number) =>
  !at || Number.isNaN(Date.parse(at)) || now - Date.parse(at) >= SCOPE_RECHECK_MS;

export async function runScopePromotion(
  opts: { now?: Date; maxApply?: number; maxLooks?: number } = {},
): Promise<ScopePromotionReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_scope")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const maxApply =
    opts.maxApply ??
    (await readLoopCap(SCOPE_ACTOR, ["scope_auto_applied"], MAX_SCOPES_PER_RUN, now)).cap;
  const maxLooks = opts.maxLooks ?? MAX_SCOPE_LOOKS_PER_RUN;

  const documents = await services.backend.documents();
  const independence = await loadIndependence(documents, now);
  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  const stored = () => [...rows.values()].map((r) => r.doc);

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

  /** The outlet of every post a look read, so an unsettled look can say whose word it has. */
  const outletOfPost = new Map<string, string>();
  const readUse = async (entry: Drone): Promise<ScopeUse> => {
    const names = scopeNames(entry);
    const seen = new Map<string, SupportPost>();
    for (const name of names)
      for (const r of await services.verification.postsMentioning(name, POSTS_PER_SCOPE))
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
    for (const p of seen.values()) outletOfPost.set(p.id, outletKey(p.outlet));
    return scopeUse(names, [...seen.values()], independence.ctx);
  };

  const report: ScopePromotionReport = {
    ...skipped("ok"),
    ran: true,
    get independence() {
      return independence.note;
    },
  };
  const view = catalogueView(stored());
  const viewOf = (id: string) => view.find((v) => v.id === id);

  // 1. Recheck what is in force and was last checked over a week ago, first, so a withdrawal is
  // never starved by new classes. A class the reports now settle the other way is withdrawn, and a
  // later run sets the other one.
  for (const doc of stored()) {
    if (report.checked >= maxLooks) break;
    if (!scopeAutoInForce(doc) || !olderThan(doc.scopeAuto?.checkedAt, now.getTime())) continue;
    const entry = viewOf(doc.id) ?? doc;
    report.checked++;
    const use = await readUse(entry);
    // The gate judges the entry as if it had no scope in force: it asks what the reports say now.
    const { scope: _scope, ...bare } = entry;
    void _scope;
    const gate = scopeGate(bare, use, now.getTime());
    if (gate.pass && gate.scope === doc.scope) {
      await save({ ...doc, scopeAuto: { ...doc.scopeAuto!, checkedAt: at } });
      continue;
    }
    // Two readers gave it because too few sources write a class word (entry-kind.server.ts), so
    // that the sources still do not settle it says nothing: only another class from them does.
    if (doc.scopeAuto?.basis && !gate.pass) {
      await save({ ...doc, scopeAuto: { ...doc.scopeAuto, checkedAt: at } });
      continue;
    }
    const reason = gate.pass
      ? `the reports now settle it as ${gate.scope}, not ${doc.scope}`
      : gate.blocks.join("; ");
    const next = withdrawScope(doc, reason, at, use.sources[doc.scope!]);
    if (!next || !(await save(next))) continue;
    report.withdrawn.push(doc.id);
    await recordAutonomyEvent(
      scopeUnappliedEvent({
        drone: doc,
        actor: SCOPE_ACTOR,
        reason: `${doc.name} is no longer scoped as ${doc.scope} - ${reason}`,
      }),
    );
  }

  // 2. Scope the entries that have none, the ones reported most recently first.
  const candidates = view
    .filter(
      (v) =>
        !v.scope &&
        scopeGate(v, undefined, now.getTime()).blocks.length === 0 &&
        // Looked at and unsettled within the week, or withdrawn and still cooling down: not yet.
        !(v.scopeCheckedAt && !olderThan(v.scopeCheckedAt, now.getTime())) &&
        !(
          v.scopeAuto?.revokedAt &&
          now.getTime() - Date.parse(v.scopeAuto.revokedAt) < cooldownMs(v.scopeAuto)
        ),
    )
    .map((v) => ({ v, last: lastReportedAt(v) }))
    .sort((a, b) => b.last - a.last);
  for (const { v } of candidates) {
    if (report.checked >= maxLooks || report.applied.length >= maxApply) break;
    const doc = rows.get(v.id)?.doc;
    if (!doc) continue;
    report.checked++;
    const use = await readUse(v);
    const gate = scopeGate(v, use, now.getTime());
    if (!gate.pass) {
      // What the look found is kept: where one source describes the entry, the gap collection
      // goes and looks for a second (collection-gaps.ts). It is a note, not a decision.
      await save({
        ...doc,
        scopeCheckedAt: at,
        scopeSeen: {
          at,
          sources: use.sources,
          inScope: use.inScope,
          outlets: [
            ...new Set(use.quotes.map((q) => outletOfPost.get(q.postId) ?? "").filter(Boolean)),
          ],
        },
      });
      continue;
    }
    const next = withScope(doc, gate, use, at);
    if (!(await save(next))) continue;
    report.applied.push(doc.id);
    await recordAutonomyEvent({
      action: "scope_auto_applied",
      actor: SCOPE_ACTOR,
      actorKind: "system",
      targetCollection: "drones",
      targetId: doc.id,
      category: SCOPE_AUTO_CATEGORY,
      before: { scope: null },
      after: {
        scope: gate.scope,
        sources: use.sources[gate.scope!],
        counts: use.sources,
        ...(next.scopeAuto?.flaps ? { reapplied: true, flaps: next.scopeAuto.flaps } : {}),
      },
      reason: `${doc.name} is ${gate.scope}: ${gate.reasons.join("; ")}`,
      reversible: true,
    });
  }
  return report;
}

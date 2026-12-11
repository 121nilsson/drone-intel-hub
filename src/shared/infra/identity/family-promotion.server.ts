import type { SupportPost } from "@/entities/drone/alias-support";
import {
  familyAutoInForce,
  familyClassGate,
  FAMILY_AUTO_CATEGORY,
  genericUse,
  withdrawFamilyClass,
  withFamilyClass,
  type GenericUse,
} from "@/entities/drone/family-class";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import { DocumentConflictError } from "@/shared/contracts/store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The identity loop for family classes: an entry becomes a family when it has two or more
 * verified variants, few figures of its own, and independent sources use its name generically
 * (entities/drone/family-class.ts), and stops being one when that no longer holds.
 *
 * Why it may run without an analyst: the gate is deterministic and reads the catalogue and the
 * reports, never a model; the class files nothing, so its withdrawal only clears it, and the
 * marker on the entry keeps what it rested on; every class and withdrawal is a ledger event; the
 * cap comes from the loop's own ledger; and an analyst who sets or clears the class owns it from
 * then on (`classReview`).
 */

export const MAX_FAMILY_CLASSES_PER_RUN = 3;
export const MAX_FAMILY_CHECKS_PER_RUN = 20;
export const FAMILY_RECHECK_MS = 24 * 3_600_000;
export const POSTS_PER_FAMILY = 300;
export const FAMILIES_ACTOR = "identity:families";

export interface FamilyPromotionReport {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  /** What the independence counting knew this run (echo networks, or why it ran on attribution alone). */
  independence?: string;
}

const skipped = (reason: string): FamilyPromotionReport => ({
  ran: false,
  reason,
  checked: 0,
  applied: [],
  withdrawn: [],
});

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

/** The ledger event for a family class taken back. Shared with the invariants' breaker. */
export function familyUnappliedEvent(args: {
  drone: Drone;
  actor: string;
  reason: string;
}): EventInput {
  const auto = args.drone.classAuto;
  return {
    action: "family_class_auto_unapplied",
    actor: args.actor,
    actorKind: "system",
    targetCollection: "drones",
    targetId: args.drone.id,
    category: FAMILY_AUTO_CATEGORY,
    before: { systemClass: "family", children: auto?.children, sources: auto?.sources },
    after: { systemClass: null },
    reason: args.reason,
    reversible: true,
  };
}

const olderThan = (at: string | undefined, now: number) =>
  !at || Number.isNaN(Date.parse(at)) || now - Date.parse(at) >= FAMILY_RECHECK_MS;

export async function runFamilyPromotion(
  opts: { now?: Date; maxApply?: number; maxChecks?: number } = {},
): Promise<FamilyPromotionReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_family")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const maxApply =
    opts.maxApply ??
    (
      await readLoopCap(
        FAMILIES_ACTOR,
        ["family_class_auto_applied"],
        MAX_FAMILY_CLASSES_PER_RUN,
        now,
      )
    ).cap;
  const maxChecks = opts.maxChecks ?? MAX_FAMILY_CHECKS_PER_RUN;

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

  const genericFor = async (entry: Drone): Promise<GenericUse> => {
    const names = [entry.name, entry.cyrillic ?? ""].filter(Boolean);
    const seen = new Map<string, SupportPost>();
    for (const name of names)
      for (const r of await services.verification.postsMentioning(name, POSTS_PER_FAMILY))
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
    return genericUse(names, [...seen.values()], independence.ctx);
  };

  const report: FamilyPromotionReport = {
    ...skipped("ok"),
    ran: true,
    get independence() {
      return independence.note;
    },
  };
  const view = catalogueView(stored());
  const viewOf = (id: string) => view.find((v) => v.id === id);

  // 1. Recheck what is in force, first, so a withdrawal is never starved by new classes.
  for (const doc of stored()) {
    if (report.checked >= maxChecks) break;
    if (!familyAutoInForce(doc) || !olderThan(doc.classAuto?.checkedAt, now.getTime())) continue;
    const entry = viewOf(doc.id) ?? doc;
    report.checked++;
    const generic = await genericFor(entry);
    const gate = familyClassGate(entry, view, generic, now.getTime());
    if (gate.pass) {
      await save({ ...doc, classAuto: { ...doc.classAuto!, checkedAt: at } });
      continue;
    }
    const reason = gate.blocks.join("; ");
    const next = withdrawFamilyClass(doc, reason, at, generic.sources);
    if (!next || !(await save(next))) continue;
    report.withdrawn.push(doc.id);
    await recordAutonomyEvent(
      familyUnappliedEvent({
        drone: doc,
        actor: FAMILIES_ACTOR,
        reason: `${doc.name} is no longer classed a family - ${reason}`,
      }),
    );
  }

  // 2. Class what the catalogue and the reports show is a family. The catalogue's own conditions
  // are checked first, so the reports are read only for an entry they could settle.
  const candidates = view
    .filter((v) => !familyAutoInForce(v))
    .map((v) => ({ v, gate: familyClassGate(v, view, undefined, now.getTime()) }))
    .filter(({ gate }) => gate.blocks.length === 0)
    .sort((a, b) => b.gate.children.length - a.gate.children.length);
  for (const { v } of candidates) {
    if (report.checked >= maxChecks || report.applied.length >= maxApply) break;
    const doc = rows.get(v.id)?.doc;
    if (!doc) continue;
    report.checked++;
    const generic = await genericFor(v);
    const gate = familyClassGate(v, view, generic, now.getTime());
    if (!gate.pass) continue;
    const next = withFamilyClass(doc, gate, generic, at);
    if (!(await save(next))) continue;
    report.applied.push(doc.id);
    await recordAutonomyEvent({
      action: "family_class_auto_applied",
      actor: FAMILIES_ACTOR,
      actorKind: "system",
      targetCollection: "drones",
      targetId: doc.id,
      category: FAMILY_AUTO_CATEGORY,
      before: { systemClass: doc.systemClass ?? null },
      after: {
        systemClass: "family",
        children: gate.children,
        ownSpecs: gate.ownSpecs,
        sources: generic.sources,
        ...(next.classAuto?.flaps ? { reapplied: true, flaps: next.classAuto.flaps } : {}),
      },
      reason: `${doc.name} is a family: ${gate.reasons.join("; ")}`,
      reversible: true,
    });
  }
  return report;
}

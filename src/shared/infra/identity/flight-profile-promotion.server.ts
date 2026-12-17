import type { SupportPost } from "@/entities/drone/alias-support";
import {
  FLIGHT_PROFILE_CATEGORY,
  flightProfileAutoInForce,
  flightProfileGate,
  withdrawFlightProfile,
  withFlightProfile,
} from "@/entities/drone/flight-profile-class";
import { catalogueView } from "@/entities/drone/identity-group";
import { cooldownMs } from "@/entities/drone/reapply";
import { familyIndex } from "@/entities/drone/relations";
import {
  lastReportedAt,
  missileUse,
  scopeNames,
  type MissileUse,
} from "@/entities/drone/scope-class";
import type { Drone } from "@/entities/drone/types";
import { DocumentConflictError } from "@/shared/contracts/store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The identity loop for the flight profile: an entry whose scope is `other` gets the ballistic
 * profile when independent sources call it a ballistic missile, with the descriptor bound to its
 * name, and none calls it another kind of missile or unmanned
 * (entities/drone/flight-profile-class.ts); the profile is withdrawn when that stops holding.
 *
 * Why it may run without an analyst: the gate is deterministic and reads the reports, never a
 * model; the profile files nothing, and setting or taking it back redoes the bounds check of the
 * entry's claims, so the withdrawal undoes everything it did; the marker on the entry keeps what it
 * rested on; every profile and withdrawal is a ledger event; the cap comes from the loop's own
 * ledger and starts at 1; and an analyst who sets or clears the profile owns it from then on
 * (`flightProfileReview`).
 */

export const MAX_PROFILES_PER_RUN = 10;
export const MAX_PROFILE_LOOKS_PER_RUN = 30;
export const PROFILE_RECHECK_MS = 7 * 24 * 3_600_000;
export const POSTS_PER_PROFILE = 300;
export const FLIGHT_PROFILE_ACTOR = "identity:flight-profile";

export interface FlightProfileReport {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  /** What the independence counting knew this run (echo networks, or why it ran on attribution alone). */
  independence?: string;
}

const skipped = (reason: string): FlightProfileReport => ({
  ran: false,
  reason,
  checked: 0,
  applied: [],
  withdrawn: [],
});

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

/** The ledger event for a profile taken back. Shared with the invariants' breaker. */
export function flightProfileUnappliedEvent(args: {
  drone: Drone;
  actor: string;
  actorKind?: EventInput["actorKind"];
  reason: string;
}): EventInput {
  const auto = args.drone.flightProfileAuto;
  return {
    action: "flight_profile_auto_unapplied",
    actor: args.actor,
    actorKind: args.actorKind ?? "system",
    targetCollection: "drones",
    targetId: args.drone.id,
    category: FLIGHT_PROFILE_CATEGORY,
    before: { flightProfile: auto?.profile ?? null, sources: auto?.sources },
    after: { flightProfile: null },
    reason: args.reason,
    reversible: true,
  };
}

const olderThan = (at: string | undefined, now: number) =>
  !at || Number.isNaN(Date.parse(at)) || now - Date.parse(at) >= PROFILE_RECHECK_MS;

export async function runFlightProfilePromotion(
  opts: { now?: Date; maxApply?: number; maxLooks?: number } = {},
): Promise<FlightProfileReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_flight_profile")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const maxLooks = opts.maxLooks ?? MAX_PROFILE_LOOKS_PER_RUN;

  const documents = await services.backend.documents();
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

  // 0. A profile the system set that an analyst has since cleared: the analyst's word already
  // stands, and the ledger is told the decision did not survive, so the cap counts it as reversed.
  const overruled = stored().filter(
    (d) =>
      d.flightProfileAuto &&
      !d.flightProfileAuto.revokedAt &&
      d.flightProfileReview &&
      d.flightProfileReview.profile !== d.flightProfileAuto.profile,
  );
  const settled: string[] = [];
  for (const doc of overruled) {
    const reason = "an analyst cleared the flight profile";
    const marker = { ...doc.flightProfileAuto!, revokedAt: at, revokedReason: reason };
    if (!(await save({ ...doc, flightProfileAuto: marker }))) continue;
    settled.push(doc.id);
    await recordAutonomyEvent(
      flightProfileUnappliedEvent({
        drone: doc,
        actor: "analyst",
        actorKind: "analyst",
        reason: `${doc.name}: ${reason}, which the system had set; it is not set again`,
      }),
    );
  }

  const view = catalogueView(stored());
  const viewOf = (id: string) => view.find((v) => v.id === id);
  const family = familyIndex(view);
  const hasVariants = (id: string) => family.variantsOf(id).size > 0;
  const inForce = stored().filter(
    (d) => flightProfileAutoInForce(d) && olderThan(d.flightProfileAuto?.checkedAt, now.getTime()),
  );
  const candidates = view
    .filter(
      (v) =>
        !v.flightProfile &&
        flightProfileGate(v, undefined, now.getTime(), hasVariants(v.id)).blocks.length === 0 &&
        // Looked at within the week, or withdrawn and still cooling down: not yet.
        !(v.flightProfileCheckedAt && !olderThan(v.flightProfileCheckedAt, now.getTime())) &&
        !(
          v.flightProfileAuto?.revokedAt &&
          now.getTime() - Date.parse(v.flightProfileAuto.revokedAt) <
            cooldownMs(v.flightProfileAuto)
        ),
    )
    .map((v) => ({ v, last: lastReportedAt(v), looked: v.flightProfileCheckedAt ?? "" }))
    // Never looked at first, then the longest since, so every entry is reached in turn however
    // many there are; among those, the ones reported most recently.
    .sort((a, b) => a.looked.localeCompare(b.looked) || b.last.localeCompare(a.last));
  // Nothing to look at: no archive read, no ledger read.
  if (!inForce.length && !candidates.length)
    return { ...skipped("ok"), ran: true, withdrawn: settled };

  const maxApply =
    opts.maxApply ??
    (
      await readLoopCap(
        FLIGHT_PROFILE_ACTOR,
        ["flight_profile_auto_applied"],
        MAX_PROFILES_PER_RUN,
        now,
      )
    ).cap;
  const independence = await loadIndependence(documents, now);
  const readUse = async (entry: Drone): Promise<MissileUse> => {
    const names = scopeNames(entry);
    const seen = new Map<string, SupportPost>();
    for (const name of names)
      for (const r of await services.verification.postsMentioning(name, POSTS_PER_PROFILE))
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
    return missileUse(names, [...seen.values()], independence.ctx);
  };

  const report: FlightProfileReport = {
    ...skipped("ok"),
    ran: true,
    withdrawn: settled,
    get independence() {
      return independence.note;
    },
  };

  // 1. Recheck what is in force and was last checked over a week ago, first, so a withdrawal is
  // never starved by new profiles.
  for (const doc of inForce) {
    if (report.checked >= maxLooks) break;
    const entry = viewOf(doc.id) ?? doc;
    report.checked++;
    const use = await readUse(entry);
    // The gate judges the entry as if it had no profile in force: it asks what the reports say now.
    const { flightProfile: _profile, ...bare } = entry;
    void _profile;
    const gate = flightProfileGate(bare, use, now.getTime(), hasVariants(entry.id));
    if (gate.pass) {
      await save({ ...doc, flightProfileAuto: { ...doc.flightProfileAuto!, checkedAt: at } });
      continue;
    }
    const reason = gate.blocks.join("; ");
    const next = withdrawFlightProfile(doc, reason, at, use.ballistic);
    if (!next || !(await save(next))) continue;
    report.withdrawn.push(doc.id);
    await recordAutonomyEvent(
      flightProfileUnappliedEvent({
        drone: doc,
        actor: FLIGHT_PROFILE_ACTOR,
        reason: `${doc.name} no longer has the ballistic profile - ${reason}`,
      }),
    );
  }

  // 2. Entries scoped as other that have no profile, the ones not looked at longest first.
  for (const { v } of candidates) {
    if (report.checked >= maxLooks || report.applied.length >= maxApply) break;
    const doc = rows.get(v.id)?.doc;
    if (!doc) continue;
    report.checked++;
    const use = await readUse(v);
    const gate = flightProfileGate(v, use, now.getTime(), hasVariants(v.id));
    if (!gate.pass) {
      await save({ ...doc, flightProfileCheckedAt: at });
      continue;
    }
    const next = withFlightProfile(doc, use, at);
    if (!(await save(next))) continue;
    report.applied.push(doc.id);
    await recordAutonomyEvent({
      action: "flight_profile_auto_applied",
      actor: FLIGHT_PROFILE_ACTOR,
      actorKind: "system",
      targetCollection: "drones",
      targetId: doc.id,
      category: FLIGHT_PROFILE_CATEGORY,
      before: { flightProfile: null },
      after: {
        flightProfile: "ballistic",
        sources: use.ballistic,
        quotes: next.flightProfileAuto?.quotes ?? [],
        ...(next.flightProfileAuto?.flaps
          ? { reapplied: true, flaps: next.flightProfileAuto.flaps }
          : {}),
      },
      reason: `${doc.name} flies a ballistic profile: ${gate.reasons.join("; ")}`,
      reversible: true,
    });
  }
  return report;
}

import {
  applyKeyMapping,
  failingKeyMappings,
  keyMappingCandidates,
  keyMayReturn,
  keyWithdrawals,
  recentKeyVetoes,
  revokeKeyMapping,
  specKeyCap,
} from "@/entities/drone/spec-key-healing";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

/**
 * The loop that maps a spec key the rules do not know onto the measurement it is a spelling
 * variant of (entities/drone/spec-key-healing.ts), and takes the mapping back when the claims
 * stop fitting the measurement's unit. The same four things as for aliases: a switch
 * (`spec_key_healing`), a deterministic gate that reads the data, a marker on every row it
 * changed with a ledger event and a way back (the key is restored exactly), and a cap per run.
 *
 * The brake is the loop cap, read from its own ledger: it grows with mappings that survive the
 * daily recheck, pauses when most recent ones were withdrawn (the withdrawing goes on) and restarts
 * at one a week after the last withdrawal. Analysts' recent undos hold it at one (specKeyCap).
 * Nothing in it is permanent: a lifetime tally kept both spec-key loops paused for good.
 */

export const MAX_KEYS_PER_RUN = 10;
export const SPEC_KEY_CATEGORY = "spec_key:auto";

export interface SpecKeyHealingReport {
  ran: boolean;
  reason: string;
  mapped: string[];
  revoked: string[];
}

const skipped = (reason: string): SpecKeyHealingReport => ({
  ran: false,
  reason,
  mapped: [],
  revoked: [],
});

/** The ledger event for a key mapping taken back: the loop's own recheck and the breaker share it. */
export function specKeyUnmappedEvent(args: {
  key: string;
  semantic: string | undefined;
  actor: string;
  reason: string;
}): Parameters<typeof recordAutonomyEvent>[0] {
  return {
    action: "spec_key_unmapped",
    actor: args.actor,
    actorKind: "system",
    targetCollection: "spec_keys",
    targetId: args.key,
    category: SPEC_KEY_CATEGORY,
    before: { semantic: args.semantic ?? null },
    after: { semantic: null },
    reason: args.reason,
    reversible: true,
  };
}

export async function runSpecKeyHealing(
  opts: { now?: Date; maxKeys?: number } = {},
): Promise<SpecKeyHealingReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("spec_key_healing")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const loop =
    opts.maxKeys !== undefined
      ? { cap: opts.maxKeys, reason: "set by the caller" }
      : await readLoopCap("identity:spec-keys", ["spec_key_mapped"], MAX_KEYS_PER_RUN, now);

  const drones = new LocalDroneRepository();
  await drones.attach(await services.backend.documents());
  const failures: string[] = [];
  const off = drones.onStorageError((m) => failures.push(m));
  const report: SpecKeyHealingReport = { ran: true, reason: "ok", mapped: [], revoked: [] };
  const events: Parameters<typeof recordAutonomyEvent>[0][] = [];
  try {
    // 1. Take back what no longer fits, first.
    for (const bad of failingKeyMappings(drones.list())) {
      let touched = 0;
      for (const d of drones.list()) {
        const next = revokeKeyMapping(d, bad.key);
        if (!next) continue;
        drones.upsert(next);
        touched++;
      }
      report.revoked.push(bad.key);
      events.push(
        specKeyUnmappedEvent({
          key: bad.key,
          semantic: bad.semantic,
          actor: "identity:aliases",
          reason: `"${bad.key}" no longer maps to ${bad.semantic}: ${bad.reason}; ${touched} entr${touched === 1 ? "y" : "ies"} restored`,
        }),
      );
    }

    // 2. Map what the gate passes, within the cap.
    const { cap, reason } = specKeyCap(loop, recentKeyVetoes(drones.list(), now));
    if (cap === 0) report.reason = `mapping paused: ${reason}`;
    const candidates = cap === 0 ? [] : keyMappingCandidates(drones.list()).filter((c) => c.pass);
    const withdrawals = keyWithdrawals(
      candidates.length
        ? await services.ledger.byActions(["spec_key_mapped", "spec_key_unmapped"], 2000)
        : [],
    );
    for (const c of candidates) {
      // Taken back on its own data, this run or earlier: it waits until the key has gained claims.
      if (report.revoked.includes(c.key)) continue;
      if (!keyMayReturn(withdrawals, c.key, c.support.claims, now)) continue;
      if (report.mapped.length >= cap) break;
      let touched = 0;
      for (const d of drones.list()) {
        const next = applyKeyMapping(d, c.key, c.semantic, {
          at,
          variantOf: c.support.variantOf,
          ...(c.scope ? { scope: c.scope } : {}),
          claims: c.support.claims,
          entries: c.support.entries,
        });
        if (!next) continue;
        drones.upsert(next);
        touched++;
      }
      if (!touched) continue;
      report.mapped.push(c.key);
      events.push({
        action: "spec_key_mapped",
        actor: "identity:aliases",
        actorKind: "system",
        targetCollection: "spec_keys",
        targetId: c.key,
        category: SPEC_KEY_CATEGORY,
        before: { semantic: null },
        after: { semantic: c.semantic, ...(c.scope ? { scope: c.scope } : {}), support: c.support },
        reason: c.scope
          ? `"${c.key}" is "${c.support.variantOf}" (${c.semantic}) scoped to "${c.scope}": ${c.support.claims} claims on ${c.support.entries} entr${c.support.entries === 1 ? "y" : "ies"}, units agree`
          : `"${c.key}" is a spelling variant of "${c.support.variantOf}" (${c.semantic}): ${c.support.claims} claims on ${c.support.entries} entr${c.support.entries === 1 ? "y" : "ies"}, units agree`,
        confidence: null,
        reversible: true,
      });
    }

    await drones.flush();
    if (failures.length) {
      report.ran = false;
      report.reason = `${failures.length} write(s) failed: ${failures.slice(0, 3).join("; ")}`;
      return report;
    }
    for (const e of events) await recordAutonomyEvent(e);
    return report;
  } finally {
    off();
  }
}

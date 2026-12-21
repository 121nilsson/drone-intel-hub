import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { sandboxRule } from "@/shared/infra/evaluation/rule-sandbox-sandbox.server";
import { withActivationLock } from "@/shared/infra/evaluation/rule-sandbox-lock.server";
import {
  bumpRuleVersion,
  recordDecision,
  rulesRepo,
  rulesSqlAvailable,
} from "@/shared/infra/evaluation/rule-sandbox-store.server";

/**
 * Who activates. The system must say what still speaks against the rule: `blockers` is asked with
 * the lock held, because an overlapping run may have used the daily cap or the category's one
 * unproven place while this one waited. An analyst is not held to that bar.
 */
export type Activation =
  { actor: "analyst" } | { actor: "autonomous"; blockers: () => Promise<string[]> };

/**
 * Activation by an analyst or by auto-promotion: re-sandbox now, activate only on a pass, then
 * hot-reload everywhere. A shadow rule that now breaks a fixture is rejected outright.
 */
export async function activateRule(id: string, by: Activation = { actor: "analyst" }) {
  if (!rulesSqlAvailable()) return { ok: false, reason: "no database configured" };
  return withActivationLock(() => activateLocked(id, by));
}

export async function activateLocked(id: string, by: Activation) {
  const { actor } = by;
  const res = await sandboxRule(id, "fast");
  if (!res.ok || !res.result) return { ok: false, reason: res.reason ?? "sandbox failed" };
  if (!res.result.passed) {
    if (res.result.regressions.length) {
      if (await rulesRepo().rejectShadow(id))
        await recordDecision(id, "rejected", "sandbox", res.result.reasons.join("; "));
    }
    return { ok: false, reason: res.result.reasons.join("; "), result: res.result };
  }
  const blockers = by.actor === "autonomous" ? await by.blockers() : [];
  if (blockers.length) return { ok: false, reason: blockers.join("; ") };
  // The sandbox takes minutes: meanwhile an analyst may have rejected the rule, or an overlapping
  // run activated it. Then nothing happened here, so nothing is recorded.
  const decidedBy = actor === "analyst" ? "analyst" : "autonomous_sandbox";
  if (!(await rulesRepo().activate(id, decidedBy)))
    return { ok: false, reason: "the rule is no longer waiting for activation" };
  await recordDecision(id, actor === "analyst" ? "activated" : "auto_activated", actor);
  await bumpRuleVersion(`${actor === "analyst" ? "activate" : "auto-activate"} ${id}`);
  // An analyst's activation is the analyst's own decision; only the system's goes to the ledger.
  if (actor === "autonomous")
    await recordAutonomyEvent({
      action: "rule_auto_activated",
      actor: "rule-sandbox:autopromote",
      actorKind: "system",
      targetCollection: "dynamic_rules",
      targetId: id,
      before: { status: "shadow" },
      after: { status: "active", sandbox: res.result.reasons },
      reason: "met the promotion bar in shadow and passed the sandbox again just before activation",
      reversible: true,
    });
  return { ok: true, result: res.result };
}

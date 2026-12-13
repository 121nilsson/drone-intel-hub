import { serverServices } from "@/shared/infra/server-services.server";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { getOrRefreshRuleSnapshot } from "@/shared/infra/heuristics/rule-registry.server";
import { documentsOf } from "@/shared/contracts/store";
import type { Drone } from "@/entities/drone/types";
import { voidedByControls } from "@/entities/drone/audit";
import type { EvalFixture } from "./evaluation-types";
import {
  emptySeedAgreement,
  readWith,
  scoreSeedAnswers,
  seedFixtures,
  type SeedAnswerRow,
  type SeedAgreement,
} from "./seed-agreement";

/**
 * The server side of the seed-set measurement: it loads the answered seed rows from
 * `verification_audit` and scores today's heuristic (active rules included) against them.
 *
 * READ-ONLY on the seed set, and the only module that touches it outside the audit: the result
 * goes to the Evaluation page to be shown beside the scores, and the answered claims go to the
 * known-answer probes (seedProbeFixtures), which measure and decide nothing. Nothing that learns
 * may read the seed set (plan §3, principle 7), so mining, shadow scoring, fixtures and promotion
 * never import this module.
 */

/** The answered, unvoided seed rows; null without a database. */
async function answeredSeedRows(): Promise<SeedAnswerRow[] | null> {
  // Every row, not only the seed's: a failed control voids the seed answers next to it, as it
  // voids audit answers (entities/drone/audit.ts), and the controls are not in the seed.
  const all = await serverServices().seedAudit.seedAuditRows();
  if (all === null) return null;
  const voided = voidedByControls(all);
  return all
    .filter((r) => r.in_seed && r.answer !== null && !voided.has(r.id))
    .map((r) => ({
      specKey: r.spec_key,
      specLabel: r.spec_label,
      value: r.value,
      ...(r.post_text ? { postText: r.post_text } : {}),
      answer: r.answer === "yes" || r.answer === "no" ? r.answer : "cannot_tell",
      ...(r.obviously_wrong ? { obviouslyWrong: true } : {}),
    }));
}

/**
 * The seed set's answered claims as known-answer probes, one per post (seedFixtures). Empty
 * without a database or without answers.
 */
export async function seedProbeFixtures(): Promise<EvalFixture[]> {
  return seedFixtures((await answeredSeedRows()) ?? []);
}

/** Today's heuristic (active rules included) scored against the answered seed rows. */
export async function seedAgreement(): Promise<
  SeedAgreement & { available: boolean; reason?: string }
> {
  try {
    const answers = await answeredSeedRows();
    if (answers === null)
      return { ...emptySeedAgreement(), available: false, reason: "no database configured" };
    if (!answers.length)
      return {
        ...emptySeedAgreement(),
        available: true,
        reason: "the seed set has no answers yet",
      };
    const catalog = (documentsOf(
      await (await serverServices().backend.documents()).load("drones"),
    ) ?? []) as unknown as Drone[];
    const heuristic = new HeuristicExtractor(1, await getOrRefreshRuleSnapshot());
    const scored = await scoreSeedAnswers(answers, (text) => readWith(heuristic, catalog, text));
    return { ...scored, available: true };
  } catch (e) {
    return {
      ...emptySeedAgreement(),
      available: false,
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}

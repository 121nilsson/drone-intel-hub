import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { getOrRefreshRuleSnapshot } from "@/shared/infra/heuristics/rule-registry.server";
import { mineHypotheses } from "@/shared/infra/evaluation/hypotheses";
import {
  candidateSample,
  CONTROL_POOL,
  mergeById,
  reviewedCandidates,
} from "@/shared/infra/evaluation/rule-sandbox-candidates.server";
import { loadFixtures } from "@/shared/infra/evaluation/rule-sandbox-fixtures.server";
import {
  loadCatalog,
  rulesRepo,
  rulesSqlAvailable,
} from "@/shared/infra/evaluation/rule-sandbox-store.server";
import { proposeRule } from "@/shared/infra/evaluation/rule-sandbox-propose.server";
import { sandboxRule } from "@/shared/infra/evaluation/rule-sandbox-sandbox.server";

/**
 * Rules sandboxed per run (budget, EVALUATION_AUTOMATION §3 princip 4; one takes about two
 * minutes). The budget is spent on the rules that have waited longest, not on this run's: until
 * 2026-12-14 only a run's own first three were sandboxed, and every other proposed rule stayed a
 * candidate for good, because the next run knew its id and passed it by.
 */
export const MAX_SANDBOX_PER_RUN = 6;
/** Most waiting rules a run counts. */
const WAITING_LIMIT = 500;

export interface MineRunResult {
  ran: boolean;
  reason: string;
  mined: number;
  proposed: number;
  sandboxed: number;
  passed: number;
  /** Proposed rules still waiting for the sandbox after this run. */
  waiting: number;
  parserDefects: number;
}

/**
 * Sandboxes the rules that wait, in the order given (oldest first), at most `max`. A rule the
 * sandbox could not run (it no longer compiles, it was moved meanwhile) still uses its turn, so
 * one stuck rule cannot hold the queue.
 */
export async function sandboxWaiting(
  waiting: readonly string[],
  sandbox: (id: string) => Promise<{ result?: { passed: boolean } | undefined }>,
  max = MAX_SANDBOX_PER_RUN,
): Promise<{ sandboxed: number; passed: number; waiting: number }> {
  let passed = 0;
  const now = waiting.slice(0, max);
  for (const id of now) if ((await sandbox(id)).result?.passed) passed++;
  return { sandboxed: now.length, passed, waiting: waiting.length - now.length };
}

/**
 * Mine hypotheses from live candidates, propose the new ones, then sandbox the proposed rules
 * that have waited longest (`sandboxWaiting`). Never activates: the ones that pass go to shadow
 * and must earn promotion there.
 */
export async function mineAndSandbox(): Promise<MineRunResult> {
  const none = { mined: 0, proposed: 0, sandboxed: 0, passed: 0, waiting: 0, parserDefects: 0 };
  if (!rulesSqlAvailable()) return { ran: false, reason: "no database configured", ...none };
  try {
    const drones = await loadCatalog();
    const fixtures = await loadFixtures(drones);
    // The miner stratifies 400 out of this pool; the pool doubles as the sandbox control set.
    const control = await candidateSample(2 * CONTROL_POOL);
    const heuristic = new HeuristicExtractor(1, await getOrRefreshRuleSnapshot({ force: true }));
    // Reviewed reports join the miner's pool, which always samples them (mineHypotheses).
    const pool = mergeById(await reviewedCandidates(drones), control);
    const mined = await mineHypotheses(pool, drones, heuristic, { sampleSize: 400, seed: 1 });
    const known = new Set(await rulesRepo().ruleIds());
    let proposed = 0;
    for (const h of mined.hypotheses) {
      if (known.has(h.id)) continue;
      const p = await proposeRule({
        kind: h.kind,
        language: h.language,
        payload: h.payload,
        targetKey: h.targetKey,
        rationale: h.rationale,
        evidence: { support: h.support, basis: h.basis, samples: h.samples },
        origin: "autonomous_sandbox",
      });
      if (p.ok && p.id) proposed++;
    }
    const drained = await sandboxWaiting(await rulesRepo().waitingCandidates(WAITING_LIMIT), (id) =>
      sandboxRule(id, "fast", { drones, control, fixtures }),
    );
    return {
      ran: true,
      reason: "ok",
      mined: mined.hypotheses.length,
      proposed,
      ...drained,
      parserDefects: mined.parserDefects,
    };
  } catch (e) {
    return { ran: false, reason: e instanceof Error ? e.message : String(e), ...none };
  }
}

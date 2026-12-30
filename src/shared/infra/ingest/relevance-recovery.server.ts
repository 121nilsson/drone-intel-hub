import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import { NAME_STOPWORDS } from "@/entities/drone/catalog-names";
import { isGenericAlias } from "@/entities/drone/alias-policy";
import {
  MAX_CONTROLS,
  MAX_SAMPLE,
  MAX_TERMS_PER_RUN,
  drawControls,
  drawSample,
  hintStanding,
  judgeReading,
  learnableTerms,
  missRate,
  readRelevanceReply,
  relevancePrompt,
  type MissRate,
} from "@/entities/dispatch/relevance-sample";
import type { RawDispatch, RelevanceCheck } from "@/entities/dispatch/types";
import { FILLER_WORDS } from "@/shared/lexicons/fillers";
import { chatCompletionOnce } from "@/shared/infra/ai-proxy.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { DRONE_HINT, buildCatalogPattern } from "@/shared/infra/ingest/ingest-relevance";
import { readHintState, refreshLearnedHints } from "@/shared/infra/ingest/relevance-hints.server";
import { parseModelJson } from "@/shared/infra/model-json";
import { readProviderEnvConfig } from "@/shared/infra/provider-env.server";
import { stateWithoutHolds } from "@/entities/drone/verification-held";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  LocalDispatchRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";
import { CHARS_PER_TOKEN, recordUsage } from "@/shared/infra/verification/entailment.server";
import { outputStop } from "@/shared/infra/loop-budget.server";

/**
 * The relevance gate checked against itself (docs/architecture.md, "Relevance recovery").
 *
 * Each run: withdraw a learned hint term whose admitted posts rarely name a system, learn a term
 * from the true misses so far, then show a model up to MAX_SAMPLE posts the gate dropped (and up to
 * MAX_CONTROLS posts known to be relevant, to measure the reader). A counted "yes" (the name is in
 * the post verbatim and is not a generic word) puts the post back in the queue with a marker and a
 * ledger event; the ordinary pipeline then decides, so a false "yes" costs one extraction.
 * Counts against the daily token ceiling shared with the identity loops.
 */

export interface RelevanceReport {
  ran: boolean;
  reason: string;
  sampled: number;
  recovered: number;
  controls: number;
  controlsSaidNo: number;
  learned: string[];
  withdrawn: string[];
  tokens: { input: number; output: number };
  /** Work was waiting and something other than the run's own cap stopped it. */
  cutShort?: boolean;
}

const none = (ran: boolean, reason: string): RelevanceReport => ({
  ran,
  reason,
  sampled: 0,
  recovered: 0,
  controls: 0,
  controlsSaidNo: 0,
  learned: [],
  withdrawn: [],
  tokens: { input: 0, output: 0 },
});

const ACTOR = "sources:relevance";

/** Words that never name a system: the name extractor's stopwords, the shared fillers, class words. */
const isStop = (w: string) => NAME_STOPWORDS.has(w) || FILLER_WORDS.has(w) || isGenericAlias(w);

export async function runRelevanceRecovery(opts: { now?: Date } = {}): Promise<RelevanceReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("relevance_recovery")) {
    await refreshLearnedHints();
    return none(false, "switched off");
  }
  if (!services.backend.capabilities.sql) return none(false, "no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const report = none(true, "ok");

  const documents = await services.backend.documents();
  const dispatches = new LocalDispatchRepository();
  const drones = new LocalDroneRepository();
  await Promise.all([dispatches.attach(documents), drones.attach(documents)]);
  const failures: string[] = [];
  const off = dispatches.onStorageError((m) => failures.push(m));
  const decisions: Parameters<typeof recordAutonomyEvent>[0][] = [];
  try {
    const posts = () => dispatches.list();

    // 1. Withdraw, then learn: no model call, from what earlier runs and the pipeline recorded.
    const state = await readHintState().catch((e) => {
      console.error("[sources:relevance] could not read the learned terms", e);
      return null;
    });
    if (state) {
      for (const term of state.active) {
        const s = hintStanding(term, posts());
        if (!s.withdraw) continue;
        report.withdrawn.push(term);
        decisions.push({
          action: "relevance_hint_withdrawn",
          actor: ACTOR,
          actorKind: "system",
          targetCollection: "relevance_hints",
          targetId: term,
          category: "relevance:hint",
          before: { active: true },
          after: { active: false, barred: true, analysed: s.analysed, withSystem: s.withSystem },
          reason: `"${term}" admitted ${s.analysed} analysed post(s), ${s.withSystem} named a system (under 20 %): withdrawn and never learned again`,
          reversible: false,
        });
      }
      const active = new Set(state.active.filter((t) => !report.withdrawn.includes(t)));
      const catalogPattern = buildCatalogPattern(catalogueOf(drones));
      const cap = (
        await readLoopCap("sources:relevance", ["relevance_hint_learned"], MAX_TERMS_PER_RUN, now)
      ).cap;
      const found = learnableTerms(posts(), {
        isStop,
        // The words come in lower case, and the gate wants a Latin name with its capital.
        gateMatches: (w) => DRONE_HINT.test(w) || (catalogPattern?.test(w.toUpperCase()) ?? false),
        known: active,
        barred: new Set([...state.barred, ...report.withdrawn]),
      });
      for (const t of found.terms.slice(0, cap)) {
        report.learned.push(t.term);
        decisions.push({
          action: "relevance_hint_learned",
          actor: ACTOR,
          actorKind: "system",
          targetCollection: "relevance_hints",
          targetId: t.term,
          category: "relevance:hint",
          before: { active: false },
          after: { active: true, ...t },
          reason: `"${t.term}" is in ${t.misses} true misses from ${t.outlets} outlets and in ${t.inJudged} of ${t.judged} dropped posts the reader judged irrelevant (${((t.inJudged / t.judged) * 100).toFixed(1)} %, under 2 %)`,
          reversible: true,
        });
      }
    }

    // 2. Read dropped posts and controls.
    const env = await readProviderEnvConfig();
    if (!env.hasKey) {
      await commit(decisions, dispatches, failures, report);
      return { ...report, ran: false, reason: "no AI provider configured" };
    }
    const verified = new Set<string>();
    for (const d of drones.list())
      for (const s of d.specs)
        for (const c of s.claims)
          // Without holds: a post that gave a claim the code verified was relevant, held path or not.
          if (c.sourceId && c.verification && stateWithoutHolds(c.verification) === "verified")
            verified.add(c.sourceId);

    const queue = [
      ...drawControls(posts(), verified, MAX_CONTROLS).map((d) => ({ d, control: true })),
      ...drawSample(posts(), MAX_SAMPLE).map((d) => ({ d, control: false })),
    ];
    if (!queue.length) report.reason = "nothing to read";
    const recovered: { d: RawDispatch; check: RelevanceCheck }[] = [];
    for (const { d, control } of queue) {
      const { system, prompt } = relevancePrompt(d.text);
      const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
      const stop = await outputStop("readers", { others: true });
      if (stop) {
        report.reason = stop;
        report.cutShort = true;
        break;
      }
      const res = await chatCompletionOnce({
        model: env.tier1Model ?? "",
        system,
        prompt,
        json: true,
        tier: "tier1",
        purpose: "relevance",
      }).catch((e: unknown) => ({ ok: false as const, error: String(e), outage: false }));
      if (!res.ok) {
        // A refusal cost nothing; any other failure may have been a paid, unusable reply.
        if (!res.outage) {
          await recordUsage("relevance", { input: estimate, output: 0 });
          report.tokens.input += estimate;
        }
        if (res.outage) {
          report.reason = "loopSpent" in res && res.loopSpent ? SHARE_SPENT : "provider outage";
          report.cutShort = true;
          break;
        }
        continue;
      }
      const spent = res.usage ?? {
        input: estimate,
        output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
      };
      await recordUsage("relevance", spent);
      report.tokens.input += spent.input;
      report.tokens.output += spent.output;
      const reply = readRelevanceReply(parseModelJson(res.content));
      // An unreadable reply is not an answer: the post is left unread for a later run, so a
      // parse failure never lowers the measured miss rate.
      if (!reply) continue;
      const reading = judgeReading(reply, d.text);
      const model = res.model ?? res.provider ?? env.tier1Model ?? "unknown";
      if (control) {
        report.controls++;
        if (reading.verdict === "no") report.controlsSaidNo++;
        dispatches.update(d.id, {
          relevanceCheck: { at, verdict: reading.verdict, model, control: true },
        });
        continue;
      }
      report.sampled++;
      if (reading.verdict === "yes") {
        report.recovered++;
        const check: RelevanceCheck = {
          at,
          verdict: "yes",
          model,
          recovered: { name: reading.name, quote: reading.quote },
        };
        recovered.push({ d, check });
        // Back to the queue with its text: the ordinary pipeline analyses it, and its verdict stands.
        dispatches.update(d.id, {
          status: "pending",
          attempts: 0,
          error: undefined,
          relevanceCheck: check,
        });
      } else dispatches.update(d.id, { relevanceCheck: { at, verdict: "no", model } });
    }
    if (queue.length && !report.cutShort && !report.sampled && !report.controls) {
      report.cutShort = true;
      report.reason = `no usable reply about any of ${queue.length} post(s)`;
    }
    for (const { d, check } of recovered)
      decisions.push({
        action: "relevance_miss_recovered",
        actor: `${ACTOR} · ${check.model}`,
        actorKind: "ai",
        targetCollection: "dispatches",
        targetId: d.id,
        category: d.sourceName,
        before: { status: "irrelevant" },
        after: {
          status: "pending",
          name: check.recovered?.name ?? "",
          quote: check.recovered?.quote ?? "",
        },
        reason: `${d.sourceName}: the gate dropped it, a reader found "${check.recovered?.name}" in it verbatim; the pipeline now analyses it and its own verdict stands (a system = a true miss, nothing = a false alarm)`,
        reversible: false,
      });
    await commit(decisions, dispatches, failures, report);
    return report;
  } finally {
    off();
  }
}

/** Write the posts first, then the ledger, so an event never describes a write that did not land. */
async function commit(
  decisions: Parameters<typeof recordAutonomyEvent>[0][],
  dispatches: LocalDispatchRepository,
  failures: string[],
  report: RelevanceReport,
): Promise<void> {
  await dispatches.flush();
  if (failures.length) {
    report.ran = false;
    report.reason = `write failed: ${failures[0]}`;
    report.recovered = 0;
    return;
  }
  for (const e of decisions) await recordAutonomyEvent(e);
  await refreshLearnedHints({ force: true });
}

/** The miss rate over `days`, from the dispatches the job reads; what the Sources panel shows. */
export async function readMissRate(days = 30): Promise<MissRate> {
  const dispatches = new LocalDispatchRepository();
  await dispatches.attach(await serverServices().backend.documents());
  return missRate(dispatches.list(), Date.now(), days);
}

/** Learned terms with their standing, for the panel. */
export async function readLearnedHints() {
  const dispatches = new LocalDispatchRepository();
  await dispatches.attach(await serverServices().backend.documents());
  const state = await readHintState();
  return state.active.map((term) => ({ term, ...hintStanding(term, dispatches.list()) }));
}

/** An analyst removes a term: the same event as a withdrawal, so it is never learned again. */
export async function removeLearnedHint(term: string, actor: string): Promise<boolean> {
  const t = term.trim().toLowerCase();
  const state = await readHintState();
  if (!state.active.includes(t)) return false;
  await recordAutonomyEvent({
    action: "relevance_hint_withdrawn",
    actor,
    actorKind: "analyst",
    targetCollection: "relevance_hints",
    targetId: t,
    category: "relevance:hint",
    before: { active: true },
    after: { active: false, barred: true },
    reason: `"${t}" removed by an analyst: never learned again`,
    reversible: false,
  });
  await refreshLearnedHints({ force: true });
  return true;
}

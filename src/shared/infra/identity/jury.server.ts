import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import { mentionsName } from "@/entities/drone/name-key";
import {
  controlError,
  juryControls,
  juryDraw,
  juryItems,
  juryPrompt,
  juryWithdraws,
  JURY_WINDOW_MS,
  modelFamily,
  readerStanding,
  readJuryReply,
  type JuryItem,
  type JuryReading,
  type JurySide,
  type ReaderStanding,
} from "@/entities/drone/identity-jury";
import type { ReaderOption } from "@/entities/drone/entailment";
import type { Drone } from "@/entities/drone/types";
import type { LedgerJson } from "@/shared/contracts/verification";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { getAvailableProviders, getProviderModel } from "@/shared/infra/ai-providers";
import { parseModelJson } from "@/shared/infra/model-json";
import { serverServices } from "@/shared/infra/server-services.server";
import { ask, CHARS_PER_TOKEN, recordUsage } from "@/shared/infra/verification/entailment.server";
import { outputStop } from "@/shared/infra/loop-budget.server";
import { decisionWithdrawal, type DecisionRef } from "./withdraw-decision.server";

/**
 * The AI brake (docs/self-healing-identity-plan.md, section 4; entities/drone/identity-jury.ts):
 * a daily sample of applied identity decisions and of hard controls, each read blind by two
 * readers from different model families. A decision is withdrawn only when both readers have
 * earned a vote on the controls and both give the answer that says it was wrong, each quoting a
 * sentence that is in the reports; the withdrawal is the loop's own and counts as its reversal.
 *
 * Readers: JURY_READERS ("provider:model,provider:model"), else deeprelay's tier-1 and tier-2
 * models. Each call is pinned to its provider and model, so a failure is a missing answer and never
 * a silent switch to another model. Tokens come from the verifier's daily ceiling, as `jury`.
 */

export const JURY_ACTOR = "identity:jury";
export const JURY_ITEMS_PER_RUN = 10;
export const JURY_CONTROLS_PER_RUN = 10;
/** Posts a reader is shown per case. */
const POSTS_PER_CASE = 2;

export interface JuryReport {
  ran: boolean;
  reason: string;
  readers: string[];
  checked: number;
  controls: number;
  withdrawn: string[];
  standing: Record<string, ReaderStanding>;
}

const skipped = (reason: string): JuryReport => ({
  ran: false,
  reason,
  readers: [],
  checked: 0,
  controls: 0,
  withdrawn: [],
  standing: {},
});

export const readerKey = (r: ReaderOption) => `${r.provider}:${r.model}`;

/**
 * Both readers' answers to one blind case, each call counted as `jury` in the readers' output for
 * the day; `stop` says why when that ends the run. Shared by the AI brake and the duplicate
 * jury (duplicate-jury.server.ts), so a case is asked, read and quote-checked one way. A reader
 * that fails has no entry in the answers, and is never replaced by another model.
 */
export async function askReaders(
  readers: readonly ReaderOption[],
  a: JurySide,
  b: JurySide,
  posts: readonly { text: string }[],
): Promise<{ answers: Map<string, JuryReading> } | { stop: string }> {
  const { system, prompt } = juryPrompt(a, b, posts);
  const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
  const answers = new Map<string, JuryReading>();
  for (const reader of readers) {
    // Its readers are fixed, so a spent share stops it: no other provider may answer for them.
    const stop = await outputStop("readers");
    if (stop) return { stop };
    const res = await ask(reader, system, prompt, "jury");
    if (!res.ok) {
      // Half a jury must not count as having read the case.
      if (res.loopSpent) return { stop: SHARE_SPENT };
      if (!res.outage) await recordUsage("jury", { input: estimate, output: 0 });
      continue;
    }
    await recordUsage(
      "jury",
      res.usage ?? { input: estimate, output: Math.ceil(res.content.length / CHARS_PER_TOKEN) },
    );
    answers.set(readerKey(reader), readJuryReply(parseModelJson(res.content), posts));
  }
  return { answers };
}

/** The two readers, or undefined when two of different model families are not configured. */
export function juryReaders(): ReaderOption[] | undefined {
  const available = getAvailableProviders();
  const configured = process.env["JURY_READERS"]?.trim();
  const readers: ReaderOption[] = configured
    ? configured.split(",").flatMap((entry) => {
        const at = entry.indexOf(":");
        const provider = entry.slice(0, at).trim();
        const model = entry.slice(at + 1).trim();
        return at > 0 && model && available.some((p) => p.name === provider)
          ? [{ provider, model }]
          : [];
      })
    : (() => {
        const p = available.find((a) => a.name === "deeprelay");
        return p
          ? [
              { provider: p.name, model: getProviderModel(p, "tier1") },
              { provider: p.name, model: getProviderModel(p, "tier2") },
            ]
          : [];
      })();
  const two = readers.slice(0, 2);
  if (two.length < 2 || modelFamily(two[0]!.model) === modelFamily(two[1]!.model)) return undefined;
  return two;
}

export interface RunRecord {
  checked: string[];
  controls: Record<string, { decided: number; errors: number }>;
}

/**
 * What the ledger holds of earlier runs inside the window: the decisions already checked and each
 * reader's control answers, `decided` and `errors`. The AI brake and the duplicate jury both write
 * `identity_jury_run` events, so a reader's vote rests on every control it was asked by either.
 */
export async function readControlTallies(now: Date) {
  const since = now.getTime() - JURY_WINDOW_MS;
  const past = (await serverServices().ledger.byActions(["identity_jury_run"], 500)).filter(
    (e) => Date.parse(e.at) >= since,
  );
  const checkedBefore = new Set<string>();
  const tallies = new Map<string, { decided: number; errors: number }>();
  const tally = (key: string, add: { decided: number; errors: number }) => {
    const t = tallies.get(key) ?? { decided: 0, errors: 0 };
    tallies.set(key, { decided: t.decided + add.decided, errors: t.errors + add.errors });
  };
  for (const e of past) {
    const r = (e.after ?? {}) as unknown as Partial<RunRecord>;
    for (const k of r.checked ?? []) checkedBefore.add(k);
    for (const [k, t] of Object.entries(r.controls ?? {})) tally(k, t);
  }
  return { checkedBefore, tallies, tally };
}

export async function runJury(opts: { now?: Date } = {}): Promise<JuryReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_jury")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const readers = juryReaders();
  if (!readers) return skipped("needs two AI readers from different model families");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const day = at.slice(0, 10);

  // What earlier runs asked: the decisions checked (not asked again within the window) and each
  // reader's control answers (what its vote rests on).
  const { checkedBefore, tallies, tally } = await readControlTallies(now);

  const documents = await services.backend.documents();
  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  const stored = [...rows.values()].map((r) => r.doc);

  const report: JuryReport = { ...skipped("ok"), ran: true, readers: readers.map(readerKey) };
  const thisRun: RunRecord = { checked: [], controls: {} };
  let stop = "";

  /** The posts a case is read against: those the decision named, else those naming both. */
  const postsFor = async (a: JurySide, b: JurySide, postIds: readonly string[]) => {
    if (postIds.length) {
      const rows = await services.verification.postTexts(postIds.slice(0, POSTS_PER_CASE));
      const texts = rows.flatMap((r) => (r.text ? [{ text: r.text }] : []));
      if (texts.length) return texts;
    }
    const found = await services.verification.postsMentioning(b.name, 50);
    const both = found.filter((p) => mentionsName(p.text, a.name));
    return (both.length ? both : found).slice(0, POSTS_PER_CASE).map((p) => ({ text: p.text }));
  };

  /** Both readers' answers to one case; undefined when the ceiling stops the run. */
  const read = async (a: JurySide, b: JurySide, posts: { text: string }[]) => {
    const result = await askReaders(readers, a, b, posts);
    if ("stop" in result) {
      stop = result.stop;
      return undefined;
    }
    return result.answers;
  };

  // 1. The controls first, so this run's answers count toward the vote on its decisions.
  for (const control of juryControls(stored, day, JURY_CONTROLS_PER_RUN)) {
    if (stop) break;
    const posts = await postsFor(control.a, control.b, []);
    const answers = await read(control.a, control.b, posts);
    if (!answers) break;
    report.controls++;
    for (const [key, reading] of answers) {
      const error = controlError(control, reading);
      if (error === undefined) continue;
      const add = { decided: 1, errors: error ? 1 : 0 };
      tally(key, add);
      const t = thisRun.controls[key] ?? { decided: 0, errors: 0 };
      thisRun.controls[key] = { decided: t.decided + 1, errors: t.errors + add.errors };
    }
  }
  for (const r of readers)
    report.standing[readerKey(r)] = readerStanding(
      tallies.get(readerKey(r)) ?? { decided: 0, errors: 0 },
    );
  const voters = readers.filter((r) => report.standing[readerKey(r)]!.votes);

  // 2. The decisions: cautioned first, then a daily draw.
  const withdrawer = decisionWithdrawal(documents, rows, at, JURY_ACTOR);
  const outcomes: { key: string; answers: Record<string, string>; withdrawn: boolean }[] = [];
  let unanswered = 0;
  for (const item of juryDraw(juryItems(stored), checkedBefore, day, JURY_ITEMS_PER_RUN)) {
    if (stop) break;
    const posts = await postsFor(item.a, item.b, item.postIds);
    const answers = await read(item.a, item.b, posts);
    if (!answers) break;
    // Both calls failed: the decision was not read, and must not count as checked for the window.
    // The run goes on, or one decision no reader can answer would keep the brake off the others.
    if (!answers.size) {
      unanswered++;
      continue;
    }
    report.checked++;
    thisRun.checked.push(item.key);
    const voting = voters.flatMap((r) => answers.get(readerKey(r)) ?? []);
    let withdrawn = false;
    if (juryWithdraws(voting, item.withdrawOn, voters.length))
      withdrawn = await withdrawer.withdraw(
        item.target as DecisionRef,
        `AI brake: ${voters.map((r) => modelFamily(r.model)).join(" and ")} each answered "${item.withdrawOn}" about ${item.a.name} and ${item.b.name}, quoting the reports`,
      );
    if (withdrawn) report.withdrawn.push(item.key);
    outcomes.push({ key: item.key, answers: summary(answers), withdrawn });
  }
  await withdrawer.settle();

  report.reason =
    stop ||
    (voters.length < 2
      ? "measuring only: a reader has not yet earned a vote on the controls"
      : unanswered
        ? `no reader answered about ${unanswered} decision(s)`
        : "ok");
  await recordAutonomyEvent({
    action: "identity_jury_run",
    actor: JURY_ACTOR,
    actorKind: "system",
    targetCollection: "drones",
    targetId: "catalogue",
    verdict: report.withdrawn.length ? "withdrew" : "kept",
    after: {
      readers: report.readers,
      checked: thisRun.checked,
      controls: thisRun.controls,
      standing: report.standing,
      outcomes,
    } as unknown as LedgerJson,
    reason: `${report.checked} decision(s) read, ${report.controls} control(s), ${report.withdrawn.length} withdrawn; ${report.reason}`,
    reversible: false,
  });
  return report;
}

const summary = (answers: Map<string, JuryReading>) =>
  Object.fromEntries(
    [...answers].map(([k, r]) => [k, `${r.answer}${r.quoted ? "" : " (no quote found)"}`]),
  );

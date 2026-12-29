import {
  entailmentPrompt,
  ENTAILMENT_VERSION,
  readEntailmentReply,
} from "@/entities/drone/entailment";
import type { ReaderOption } from "@/entities/drone/entailment";
import { modelFamily } from "@/entities/drone/identity-jury";
import {
  KNOWN_ANSWER_KIND,
  knownAnswers,
  knownControlId,
  knownStandings,
  planKnownAnswers,
  type KnownAnswer,
  type KnownStanding,
} from "@/entities/drone/known-answers";
import { readerHolds } from "@/entities/drone/claim-review";
import {
  applyHolds,
  planHolds,
  releaseHold,
  waitsForHold,
  type HoldChange,
} from "@/entities/drone/reader-hold";
import type { Drone } from "@/entities/drone/types";
import type { ReaderHoldStatus } from "@/shared/contracts/reader-hold";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { externalProbeFixtures } from "@/shared/infra/evaluation/external-answers.server";
import { loadProbeFixtures } from "@/shared/infra/evaluation/probe-fixtures.server";
import { outputStop } from "@/shared/infra/loop-budget.server";
import { parseModelJson } from "@/shared/infra/model-json";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { ask, CHARS_PER_TOKEN, recordUsage } from "./entailment.server";

/**
 * The second reader's hold on verified values (entities/drone/reader-hold.ts): what earns it, the
 * run that stamps it, and the owner's way back. Kept apart from the votes, which act on claims the
 * checks left uncertain and are earned on other controls.
 */

export const READER_HOLD_ACTOR = "verification:hold";

/** The most values one run may hold, however good the record (loop-cap.ts grows towards it). */
export const HOLDS_PER_RUN = 10;

/** Known answers asked per hourly controls run, until each reader's record is settled. */
export const KNOWN_ANSWERS_PER_RUN = 10;

/** Questions a reader may fail on in one run before it is left for the next. */
const FAILURES_PER_READER = 2;

/**
 * Answers a reader failed on, asked last: the order is fixed, so one it always fails on would else
 * be the first of every run. In memory, as the second reader's own unanswered questions are.
 */
const failedOn = new Set<string>();

/**
 * The known answers in force: the git corpus and Wikidata's. Those two models agreed on
 * (`eval_corpus` origin `agreement`) are left out, since the reader may be one of the two.
 */
async function answersInForce(): Promise<KnownAnswer[]> {
  return knownAnswers([
    ...loadProbeFixtures().filter((f) => f.kind === "positive"),
    ...(await externalProbeFixtures()),
  ]);
}

async function record() {
  const [answers, rows] = await Promise.all([
    answersInForce(),
    serverServices().verification.knownAnswerRows(ENTAILMENT_VERSION),
  ]);
  return { answers, rows, standings: knownStandings(rows, answers) };
}

export interface KnownAnswerRun {
  asked: number;
  /** "contradicted" on an answer known to be right. */
  contradicted: number;
  tokens: { input: number; output: number };
}

/**
 * Put known answers to the readers, the one with the most contradictions waiting for a verdict on it
 * first, then the one asked least. A reader that fails is left for the next run.
 */
export async function askKnownAnswers(
  drones: readonly Drone[],
  options: readonly ReaderOption[],
): Promise<KnownAnswerRun> {
  const run: KnownAnswerRun = { asked: 0, contradicted: 0, tokens: { input: 0, output: 0 } };
  if (!autonomySwitchEnabled("reader_hold")) return run;
  const { verification } = serverServices();
  const { answers, rows, standings } = await record();
  const status = new Map(standings.map((s) => [s.family, s.status]));
  const asked = new Set(rows.map((r) => r.claimId));
  const waiting = new Map<string, number>();
  for (const d of drones)
    for (const s of d.specs)
      for (const c of s.claims)
        if (waitsForHold(c)) {
          const f = modelFamily(c.entailment!.model);
          waiting.set(f, (waiting.get(f) ?? 0) + 1);
        }
  const count = (o: ReaderOption) =>
    rows.filter((r) => r.model && modelFamily(r.model) === modelFamily(o.model)).length;
  const readers = options
    .filter((o, i) => options.findIndex((x) => modelFamily(x.model) === modelFamily(o.model)) === i)
    .map((o) => ({ o, waits: waiting.get(modelFamily(o.model)) ?? 0, n: count(o) }))
    .sort((a, b) => b.waits - a.waits || a.n - b.n);

  for (const { o: reader } of readers) {
    const plan = (skip: ReadonlySet<string>) =>
      planKnownAnswers(
        answers,
        skip,
        reader.model,
        KNOWN_ANSWERS_PER_RUN - run.asked,
        status.get(modelFamily(reader.model)),
      );
    const fresh = plan(new Set([...asked, ...failedOn]));
    const due = fresh.length ? fresh : plan(asked);
    let failures = 0;
    for (const answer of due) {
      if (await outputStop("readers", { others: true })) return run;
      const { system, prompt, truncated } = entailmentPrompt(answer.text, [answer.question]);
      const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
      const res = await ask(reader, system, prompt, "controls", true);
      if (!res.ok) {
        if (!res.outage) {
          await recordUsage("controls", { input: estimate, output: 0 });
          run.tokens.input += estimate;
        }
        // Refused for itself (paused, over its budget), it would refuse the next one too.
        if (res.outage && !res.unanswered && !res.oversized) break;
        failedOn.add(knownControlId(answer, reader.model));
        if (++failures >= FAILURES_PER_READER) break;
        continue;
      }
      failedOn.delete(knownControlId(answer, reader.model));
      const spent = res.usage ?? {
        input: estimate,
        output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
      };
      await recordUsage("controls", spent);
      run.tokens.input += spent.input;
      run.tokens.output += spent.output;
      const reply = readEntailmentReply(
        parseModelJson(res.content),
        [answer.question.ref],
        answer.text,
        truncated,
      ).get(answer.question.ref)!;
      await verification.recordControl({
        kind: KNOWN_ANSWER_KIND,
        claimId: knownControlId(answer, reader.model),
        // No catalogue entry and no claim: the answer is about a post in the corpus.
        droneId: answer.question.system,
        specKey: answer.semantic,
        family: answer.family,
        language: answer.language,
        sourceId: answer.postId,
        trueValue: answer.question.value,
        alteredValue: answer.question.value,
        askedDroneId: null,
        verdict: reply.verdict,
        span: reply.span ?? null,
        provider: reader.provider,
        model: reader.model,
        entailmentVersion: ENTAILMENT_VERSION,
      });
      run.asked++;
      if (reply.verdict === "contradicted") run.contradicted++;
    }
    if (run.asked >= KNOWN_ANSWERS_PER_RUN) break;
  }
  return run;
}

const target = (c: HoldChange) => `${c.droneId}/${c.specKey}/${c.claimId}`;

const share = (s: KnownStanding | undefined) =>
  s
    ? `it contradicted ${s.falseObjections} of ${s.supported + s.falseObjections} known answers (at most ${(s.bound * 100).toFixed(1)} %)`
    : "its record on known answers is not in";

/**
 * One run of the hold: release what no longer has its reason, hold what has one within the cap, and
 * write one ledger row for each. Best effort, as the votes are: a failure leaves the holds as they
 * were, which the next run corrects.
 */
export async function stampHolds(drones: LocalDroneRepository): Promise<void> {
  try {
    const enabled = autonomySwitchEnabled("reader_hold");
    const standings = enabled ? (await record()).standings : [];
    const plan = (cap: number) => planHolds(drones.list(), standings, { enabled, cap });
    const wanted = plan(HOLDS_PER_RUN);
    if (!wanted.changes.length) return;
    // The ledger is read only when there is something to hold.
    const { changes } = wanted.changes.some((c) => c.action === "applied")
      ? plan(
          (
            await readLoopCap(
              READER_HOLD_ACTOR,
              ["entailment_hold_applied"],
              HOLDS_PER_RUN,
              new Date(),
            )
          ).cap,
        )
      : wanted;
    if (!changes.length) return;
    const at = new Date().toISOString();
    const byClaim = new Map(changes.map((c) => [c.claimId, c]));
    const failed = new Set<string>();
    const off = drones.onStorageError((m) => failed.add(m));
    try {
      for (const d of drones.list()) {
        const next = applyHolds(d, byClaim, at);
        if (next !== d) drones.upsert(next, (fresh) => applyHolds(fresh, byClaim, at));
      }
      await drones.flush();
    } finally {
      off();
    }
    if (failed.size) throw new Error([...failed][0]);
    // What a conflict left alone is not in the ledger either.
    const held = new Set(
      drones
        .list()
        .flatMap((d) => d.specs.flatMap((s) => s.claims))
        .filter((c) => c.readerHold && !c.readerHold.releasedAt)
        .map((c) => c.id),
    );
    const standing = new Map(standings.map((s) => [s.family, s]));
    for (const c of changes) {
      if (c.action === "moved") continue;
      const applied = c.action === "applied";
      if (held.has(c.claimId) !== applied) continue;
      await recordAutonomyEvent({
        action: applied ? "entailment_hold_applied" : "entailment_hold_released",
        actor: READER_HOLD_ACTOR,
        actorKind: "verifier",
        targetCollection: "drones",
        targetId: target(c),
        before: { grade: applied ? "confirmed" : "unconfirmed", source: c.source, value: c.value },
        after: {
          grade: applied ? "unconfirmed" : "confirmed",
          ...(applied && c.span ? { span: c.span } : {}),
        },
        reason: applied
          ? `${c.droneName}: the checks verified "${c.value}", and the second reader (${c.family}) says the report gives something else, quoting it; ${share(standing.get(c.family))}. The value is shown as unconfirmed`
          : `${c.droneName}: the hold on "${c.value}" is released: ${c.why}`,
        reversible: true,
      });
    }
  } catch (e) {
    console.warn("[verification:ai] could not stamp the reader's holds", e);
  }
}

/** The owner's undo of one hold, from its Ledger row. The claim is not held again as it stands. */
export async function undoReaderHold(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const refuse = (reason: string) => ({ withdrawn: false, reason });
  const { backend } = serverServices();
  // By its id: the attribute may have been filed under another key since the hold was written.
  const [droneId = "", , claimId = ""] = targetId.split("/");
  const drones = new LocalDroneRepository();
  await drones.attach(await backend.documents());
  const drone = drones.list().find((d) => d.id === droneId);
  const claim = drone?.specs.flatMap((s) => s.claims).find((c) => c.id === claimId);
  if (!drone || !claim) return refuse("the value is no longer on the entry");
  if (!claim.readerHold || claim.readerHold.releasedAt) return refuse("it is not held");
  const at = new Date().toISOString();
  await drones.confirmed.edit(droneId, (d) => releaseHold(d, claimId, at));
  const value = claim.raw ?? String(claim.value);
  const recorded = await recordAutonomyEvent({
    action: "entailment_hold_released",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "drones",
    targetId,
    before: { grade: "unconfirmed", source: claim.source, value },
    after: { grade: "confirmed" },
    reason: `${drone.name}: the owner took back the hold on "${value}"; it is not held again unless the claim or its report changes`,
    reversible: false,
  });
  return recorded
    ? { withdrawn: true, reason: "taken back" }
    : refuse("the hold is off, but the ledger did not record it");
}

/** What the hold rests on and what it has done, for the Autonomy page. Read-only. */
export async function readerHoldStatus(): Promise<ReaderHoldStatus> {
  const { backend } = serverServices();
  const { answers, standings } = await record();
  const rows = backend.capabilities.sql
    ? ((await (await backend.documents()).load("drones")) ?? [])
    : [];
  const claims = rows.flatMap(({ doc }) => doc.specs.flatMap((s) => s.claims));
  return {
    on: autonomySwitchEnabled("reader_hold"),
    answers: answers.length,
    readers: standings,
    held: claims.filter(readerHolds).length,
    waiting: claims.filter(waitsForHold).length,
    ownerReleased: claims.filter((c) => c.readerHold?.releasedAt).length,
  };
}

import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import { challengerStrata } from "@/entities/drone/challenger";
import { parseModelJson } from "@/shared/infra/model-json";
import {
  ENTAILMENT_VERSION,
  confirmedOrder,
  extractorModels,
  entailmentPrompt,
  entailmentQuestion,
  independentReader,
  lostQuote,
  needsEntailment,
  questionsOf,
  readEntailmentReply,
  readingOrder,
  textHash,
  toEntailment,
  type EntailmentQuestion,
  type ReaderOption,
} from "@/entities/drone/entailment";
import { ANALYST_SOURCE } from "@/entities/drone/claim-review";
import { catalogNames } from "@/entities/drone/catalog-names";
import type { ClaimEntailment, Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { cleanReading } from "@/entities/drone/claim-reading";
import { suspectVoice } from "@/entities/dispatch/injection-scan";
import type { SecondReaderRun } from "@/shared/contracts/verification";
import type { AiPurpose } from "@/shared/contracts/ai-usage-repo";
import { transportError } from "@/shared/infra/ai-provider-errors.server";
import { chatCompletionOnce } from "@/shared/infra/ai-proxy.server";
import { cooling } from "@/shared/infra/ai-provider-state.server";
import { getAvailableProviders, getProviderModel } from "@/shared/infra/ai-providers";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { outputStop } from "@/shared/infra/loop-budget.server";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  claimFingerprint,
  readerInputHash,
  readerRow,
} from "@/shared/infra/verification/audit-freeze.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { claimStratum, stampReaderVotes } from "@/entities/drone/reader-vote";
import { controlStrata } from "@/entities/drone/verifier-controls";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { stampImageReaderVotes } from "@/shared/infra/verification/image-vote.server";
import { stampHolds } from "@/shared/infra/verification/reader-hold.server";
import { radarSteering } from "@/shared/infra/radar/steering.server";
import { consensus } from "@/entities/drone/consensus";

/**
 * The second reader on the server (plan §4.3, step 5; §9 Phase 2, step 3): for each post, one or
 * more questions of a few claims to a model that extracted none of them, asking which of them the post
 * states.
 *
 * The answers land on `SpecClaim.entailment`; the deterministic state does not change. The reader
 * holds a vote where its injected controls earn it (reader-vote.ts): every run re-stamps
 * `entailment.vote` from the controls' strata, and a "supported" with a vote confirms an uncertain
 * claim in consensus; where its true controls earn an objection, a "contradicted" that quotes the
 * post takes an uncertain claim out of the count. Each grade a vote moves is written to the ledger.
 *
 * Which claims: those the deterministic checks left uncertain, which is where a second reader can
 * add something, and every claim a person has audited, which is what the reader is measured on. With
 * what a run has left it reads the claims the checks verified, which it may hold (reader-hold.ts).
 */

/**
 * A positive whole number from the environment, else the default. An empty or malformed value
 * ("", "5M", "abc") must not become 0, which blocks every run, or NaN, which no comparison ever
 * exceeds - a ceiling that is quietly never enforced. Underscores are allowed: 5_000_000.
 */
function positiveFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw.replace(/_/g, ""));
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  console.warn(`[verification:ai] ${name}=${raw} is not a positive number; using ${fallback}`);
  return fallback;
}

/**
 * Questions asked per run, a question being up to `CLAIMS_PER_QUESTION` claims of one post: the
 * backlog spreads over a few hourly runs instead of one long one. Only a question some reader
 * took counts. Until 2026-12-25 one that every reader refused counted too, so with 80 posts waiting a
 * run could end after one real question, and the posts another reader could have taken stood behind
 * the cap.
 */
const QUESTIONS_PER_RUN = positiveFromEnv("VERIFIER_POSTS_PER_RUN", 40);
/**
 * The claims whose last question got no answer. Each is asked about alone and after the others. One
 * that `rests` is not asked for `UNANSWERED_WAIT_MS`: every reader that may read it took the question
 * and failed on it, while answering others. Without that, the reader or the hour may be at fault and
 * not the question. Kept in memory, like the providers' cooldowns: a restart only means it is asked
 * again sooner.
 */
const UNANSWERED_WAIT_MS = 86_400_000;
const unansweredClaims = new Map<string, { at: number; rests: boolean }>();
/**
 * How long this loop leaves a reader alone that refused without a cooldown of its own (a budget, a
 * network that is down): asked for every post, it would refuse the whole backlog one by one.
 */
const REFUSED_PAUSE_MS = 60_000;
/**
 * How long one run waits, in all, for a reader that is cooling down: two of the five-minute pauses
 * a model gets after two timeouts in a row. Without it such a pause ended the run for every post
 * only that reader may read.
 */
const COOLDOWN_WAIT_MS = 10 * 60_000;
/** The shortest wait, so a cooldown about to end cannot turn the run into a busy loop. */
const MIN_WAIT_MS = 5_000;
/**
 * The posts a run reads again only because an earlier answer was lost to its quote (119 on
 * 2026-12-22, one call each, about 3,200 weighted output tokens): 48 a day, so the repair takes
 * days and about 2 % of the provider account's daily allowance.
 */
const REREAD_POSTS_PER_RUN = 2;
/**
 * The part of the readers' day the verified claims may be read in. What is used counts whoever used
 * it, so past half of it the rest is left to the uncertain claims, the controls and the jury.
 */
const VERIFIED_CEILING_SHARE = 0.5;
/** Questions answered between writes: what a restart in the middle of a run can lose. */
const QUESTIONS_PER_WRITE = 5;

/** Characters per token, for a provider that reports no usage. Conservative for Cyrillic. */
export const CHARS_PER_TOKEN = 3;

/**
 * Reader order: VERIFIER_PROVIDERS (comma list), else the readers that answered when this was
 * built first (2026-11-01: NVIDIA's nemotron-super returned 404, deeprelay 403). A provider reads
 * with VERIFIER_<NAME>_MODEL, else its tier-2 model.
 */
export function readerOptions(): ReaderOption[] {
  const order = (process.env["VERIFIER_PROVIDERS"] ?? "groq,mistral,nvidia,deeprelay,openrouter")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const available = getAvailableProviders();
  return order.flatMap((name) => {
    const p = available.find((a) => a.name === name);
    if (!p) return [];
    const model =
      process.env[`VERIFIER_${p.name.toUpperCase()}_MODEL`]?.trim() || getProviderModel(p, "tier2");
    return [{ provider: p.name, model }];
  });
}

/**
 * Whether a model may have extracted the claim. A heuristic or reference claim names no model and
 * needs none: no model read it, so any reader is a second one.
 */
const isAiExtracted = (c: SpecClaim) =>
  c.extractionEngine !== "heuristic" && c.extractionEngine !== "reference";

export async function recordUsage(purpose: string, used: { input: number; output: number }) {
  await serverServices().verification.recordUsage(purpose, used);
}

interface Target {
  drone: Drone;
  claim: SpecClaim & { id: string };
  spec: SpecAttribute;
  attribute: string;
}

const isMachineClaim = (c: SpecClaim) =>
  c.source !== ANALYST_SOURCE && c.extractionEngine !== "analyst";

/** One question of a run: some of the claims one post is due for. */
interface Question {
  post: { id: string; text: string; hash: string; due: Target[] };
  due: Target[];
  /** The readers that took it and gave no usable answer. */
  failed: Set<ReaderOption>;
  /**
   * The readers that turned down this question and not the others (too large, a rejected request).
   * Like the failed ones they are not sent it again in this run, or it would go out every few seconds.
   */
  declined: Set<ReaderOption>;
}

/** What one call to one reader came to: an answer, or a reason it gave none. */
type Attempt =
  | { ok: true; content: string; usage?: { input: number; output: number } }
  | {
      ok: false;
      outage: boolean;
      error?: string;
      loopSpent?: boolean;
      unanswered?: boolean;
      oversized?: boolean;
    };

/**
 * One call, never throwing. A pinned provider is called directly, and that path throws on a bad
 * base URL or a body that stalls; a throw here would end the run and lose every verdict it had
 * already paid for, so it counts as a failed attempt like any other.
 */
export async function ask(
  reader: ReaderOption,
  system: string,
  prompt: string,
  purpose: AiPurpose = "entailment",
  /** Give up after one timeout or rate limit: the caller has another reader or question to go to. */
  moveOn = false,
): Promise<Attempt> {
  try {
    const res = await chatCompletionOnce({
      provider: reader.provider,
      model: reader.model,
      system,
      prompt,
      json: true,
      tier: "tier2",
      purpose,
      ...(moveOn ? { moveOn } : {}),
    });
    return res.ok
      ? { ok: true, content: res.content, ...(res.usage ? { usage: res.usage } : {}) }
      : {
          ok: false,
          outage: res.outage === true,
          error: res.error,
          ...(res.loopSpent ? { loopSpent: true } : {}),
          ...(res.unanswered ? { unanswered: true } : {}),
          ...(res.oversized ? { oversized: true } : {}),
        };
  } catch (e) {
    console.warn(`[verification:ai] ${reader.provider} threw`, e);
    return {
      ok: false,
      outage: false,
      error: String((e as Error)?.message ?? e),
      // The reply's body stalled until the timeout.
      ...(transportError(e) === "Provider timeout" ? { unanswered: true } : {}),
    };
  }
}

let running: Promise<SecondReaderRun> | undefined;

/** One run at a time: the button joins the hourly run under way, or both would ask the same. */
export function runEntailment(): Promise<SecondReaderRun> {
  running ??= readDueClaims().finally(() => {
    running = undefined;
  });
  return running;
}

/** What a restart forgets: the run under way and which claims got no answer. For tests. */
export function resetReaderRun(): void {
  running = undefined;
  unansweredClaims.clear();
}

/**
 * The claims of figures whose sources disagree, and those of the figures the radar's newest night
 * listed, when there is one that is not old. None while `radar_steering` is off.
 */
async function contestedClaims(
  posts: readonly { due: readonly Target[] }[],
): Promise<ReadonlySet<string>> {
  if (!autonomySwitchEnabled("radar_steering")) return new Set();
  const radar = await radarSteering(Date.now());
  const specs = new Set(posts.flatMap((p) => p.due.map((t) => t.spec)));
  const disputed = [...specs].filter((s) => s.claims.length > 1 && consensus(s).disputed);
  return new Set([
    ...(radar?.claims ?? []),
    ...disputed.flatMap((s) => s.claims.flatMap((c) => c.id ?? [])),
  ]);
}

async function readDueClaims(): Promise<SecondReaderRun> {
  const empty = {
    posts: 0,
    claims: 0,
    supported: 0,
    unsupported: 0,
    contradicted: 0,
    notFound: 0,
    uncertain: 0,
    deferred: 0,
    unanswered: 0,
    noReader: 0,
  };
  const tokens = { input: 0, output: 0 };
  const { backend, verification, audit } = serverServices();
  if (!backend.capabilities.sql)
    return { ran: false, reason: "no database configured", ...empty, tokens };

  const drones = new LocalDroneRepository();
  await drones.attach(await backend.documents());
  // Votes are re-stamped even when no new reading is taken, so turning the vote off, or a stratum
  // drifting over budget, takes effect on the next run whatever the reader's own switch says.
  if (!autonomySwitchEnabled("ai_verifier")) {
    await stampVotes(drones);
    await stampHolds(drones);
    return { ran: false, reason: "AI_VERIFIER=off", ...empty, tokens };
  }
  let options = readerOptions();
  if (!options.length) {
    await stampVotes(drones);
    await stampHolds(drones);
    return { ran: false, reason: "no AI provider configured", ...empty, tokens };
  }

  const audited = new Set(await audit.auditedClaimIdsExceptControls());

  // Every candidate claim, grouped by the post it came from. The ones the checks verified are kept
  // apart: a hold (reader-hold.ts) is all a reading can give them, so they are read last, and one
  // that could never be held is not read.
  const byPost = new Map<string, Target[]>();
  const verifiedByPost = new Map<string, Target[]>();
  const mayHold = autonomySwitchEnabled("reader_hold");
  for (const drone of drones.list())
    for (const spec of drone.specs)
      for (const claim of spec.claims) {
        if (!claim.id || !claim.sourceId || !isMachineClaim(claim)) continue;
        const wanted = audited.has(claim.id) || claim.verification?.state === "uncertain";
        const verified =
          mayHold &&
          claim.verification?.state === "verified" &&
          claim.extractionEngine !== "reference" &&
          !claim.review &&
          !claim.autoCorrection?.applied &&
          (!!claim.model || !isAiExtracted(claim)) &&
          !suspectVoice(claim);
        if (!wanted && !verified) continue;
        const group = wanted ? byPost : verifiedByPost;
        const list = group.get(claim.sourceId) ?? [];
        list.push({
          drone,
          claim: claim as SpecClaim & { id: string },
          spec,
          attribute: spec.label,
        });
        group.set(claim.sourceId, list);
      }
  const ids = [...new Set([...byPost.keys(), ...verifiedByPost.keys()])];
  const posts = new Map(
    ids.length
      ? (await verification.postTexts(ids)).flatMap((r) => (r.text ? [[r.id, r] as const] : []))
      : [],
  );
  // Only what still needs reading against the post as it stands: audited claims first, because
  // they are what the reader is measured on, then the newest posts.
  const now = Date.now();
  const rests = (t: Target) => {
    const last = unansweredClaims.get(t.claim.id);
    return !!last?.rests && now - last.at < UNANSWERED_WAIT_MS;
  };
  /** Posts with a claim that rests after a question nobody answered. */
  const resting = new Set<string>();
  const dueIn = (group: ReadonlyMap<string, Target[]>) =>
    [...group.entries()].flatMap(([id, targets]) => {
      const post = posts.get(id);
      if (!post?.text) return [];
      const text = post.text;
      const hash = textHash(text);
      // A reading is only current for the claim it was given on: a changed figure under an
      // unchanged post is read again, and so is a reading that never recorded the claim.
      const stale = targets.filter((t) =>
        needsEntailment(
          t.claim,
          hash,
          claimFingerprint(t.drone, t.spec, t.claim, text),
          text.length,
        ),
      );
      const wanted = targets.filter((t) => stale.includes(t) || lostQuote(t.claim));
      const due = wanted.filter((t) => !rests(t));
      if (due.length < wanted.length) resting.add(id);
      return due.length
        ? [
            {
              id,
              text: post.text,
              at: +post.created_at,
              hash,
              due,
              again: !due.some((t) => stale.includes(t)),
            },
          ]
        : [];
    });
  const waiting = dueIn(byPost).sort(
    (a, b) =>
      Number(b.due.some((t) => audited.has(t.claim.id))) -
        Number(a.due.some((t) => audited.has(t.claim.id))) || b.at - a.at,
  );
  const first = readingOrder(waiting, REREAD_POSTS_PER_RUN, Math.floor(now / 3_600_000));
  const later = waiting.length - first.length;
  const confirmed = dueIn(verifiedByPost);
  const verifiedDue = confirmedOrder(confirmed, await contestedClaims(confirmed));

  const verdicts = new Map<string, ClaimEntailment>();
  const postTexts = new Map<string, string>();
  // Answers paid for and not yet stored. A run can take half an hour or more and a restart
  // ends it without the `finally`, so they are written every few questions, not once at the end.
  let unwritten = new Map<string, ClaimEntailment>();
  let questionsUnwritten = 0;
  const write = async () => {
    const batch = unwritten;
    await writeVerdicts(drones, batch);
    // Not written twice, and kept for the last write when this one failed.
    unwritten = new Map();
    questionsUnwritten = 0;
    // A new reading carries no vote: stamped with every write, or a claim read again would lose the
    // vote or objection it held until the run ends.
    await stampVotes(drones);
    await appendAuditHistory(batch, postTexts);
  };
  let asked = 0;
  let stop = "";
  /** Providers that refused because this loop's share of their account's day is used. */
  const spentProviders = new Set<string>();
  let planned: Question[] = [];
  /** Questions every reader that may read them took and none answered. */
  const unanswered: Question[] = [];
  /** Questions no reader took and no reader is left for in this run. */
  const declined: Question[] = [];
  /** Questions that wait for a reader that is paused or refused. */
  let passedOver: Question[] = [];
  /** What the run left unread before it went on to the verified claims. */
  let leftUnread: Question[];
  let leftUnanswered: Question[];
  /** Readers that answered a question in this run, so one they failed on is at fault itself. */
  const answering = new Set<ReaderOption>();
  const refusedUntil = new Map<ReaderOption, number>();

  const extractorsOf = (due: readonly Target[]) =>
    new Set(due.flatMap((t) => extractorModels(t.claim)));
  /** The readers that extracted none of the claims. */
  const readersOf = (due: readonly Target[]) => {
    const extractors = extractorsOf(due);
    return options.filter((o) => !extractors.has(o.model));
  };
  /** The readers that may still answer a question: independent, and not yet tried in vain. */
  const readersFor = (q: Question) =>
    readersOf(q.due).filter((o) => !q.failed.has(o) && !q.declined.has(o));
  /** How long a reader is still paused, 0 when it can be asked. */
  const pausedFor = (o: ReaderOption) =>
    Math.max(cooling(o.provider, o.model)?.ms ?? 0, (refusedUntil.get(o) ?? 0) - Date.now(), 0);

  /** Ask the free readers in turn until one answers. */
  const read = async (question: Question): Promise<void> => {
    const { post, due } = question;
    // entailmentQuestion uses the clean reading, not the raw clipping: a fragment like "ssia
    // Developing 800km/h" made the reader say "unsupported" for a figure the post plainly states.
    const questions: EntailmentQuestion[] = due.map((t, i) =>
      entailmentQuestion(String(i + 1), t.drone, t.spec, t.claim),
    );
    const { system, prompt, truncated } = entailmentPrompt(post.text, questions);
    const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
    let counted = false;
    const count = () => {
      if (!counted) asked++;
      counted = true;
    };
    // A failed reader moves the question to the next independent one, never to a model that
    // extracted a claim in it.
    let remaining = readersFor(question).filter((o) => !pausedFor(o));
    for (;;) {
      const reader = independentReader(remaining, extractorsOf(due));
      if (!reader) break;
      remaining = remaining.filter((o) => o !== reader);
      const res = await ask(reader, system, prompt, "entailment", true);
      if (!res.ok) {
        if (res.unanswered) question.failed.add(reader);
        if (res.unanswered || !res.outage) count();
        if (res.loopSpent) {
          spentProviders.add(reader.provider);
          options = options.filter((o) => o.provider !== reader.provider);
        } else if (res.outage && !res.oversized && !pausedFor(reader))
          refusedUntil.set(reader, Date.now() + REFUSED_PAUSE_MS);
        else if (!res.unanswered && !pausedFor(reader)) question.declined.add(reader);
        // A refusal (rate limit, auth, outage) cost nothing; any other failure may have been a
        // reply that was paid for and unusable, so the prompt is counted against the ceiling.
        if (!res.outage) {
          await recordUsage("verifier", { input: estimate, output: 0 });
          tokens.input += estimate;
        }
        continue;
      }
      count();
      answering.add(reader);
      const spent = res.usage ?? {
        input: estimate,
        output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
      };
      await recordUsage("verifier", spent);
      tokens.input += spent.input;
      tokens.output += spent.output;
      const answers = readEntailmentReply(
        parseModelJson(res.content),
        questions.map((q) => q.ref),
        post.text,
        truncated,
      );
      const at = new Date().toISOString();
      // One call can carry several claims, so they share the input hash; each keeps its own
      // fingerprint.
      const inputHash = readerInputHash(system, prompt);
      due.forEach((t, i) => {
        const answer = answers.get(String(i + 1))!;
        const known = !!t.claim.model || !isAiExtracted(t.claim);
        const verdict: ClaimEntailment = {
          ...toEntailment(answer, reader, post.hash, at, known, {
            claimFingerprint: claimFingerprint(t.drone, t.spec, t.claim, post.text),
            readerInputHash: inputHash,
            truncated,
          }),
          stratum: claimStratum(t.spec, t.claim, post.text),
        };
        verdicts.set(t.claim.id, verdict);
        unwritten.set(t.claim.id, verdict);
        postTexts.set(t.claim.id, post.text);
        unansweredClaims.delete(t.claim.id);
      });
      if (++questionsUnwritten >= QUESTIONS_PER_WRITE) await write();
      return;
    }
    if (readersFor(question).length) passedOver.push(question);
    else if (question.failed.size) unanswered.push(question);
    else if (question.declined.size) declined.push(question);
    // Neither: its last reader has no tokens left today, which the run reports by itself.
  };

  /** Remember the claims a reader failed on, once the run has shown which readers work. */
  const markUnanswered = () => {
    const at = Date.now();
    const mark = (q: Question, rests: boolean) => {
      for (const t of q.due) unansweredClaims.set(t.claim.id, { at, rests });
    };
    for (const q of planned)
      if (q.failed.size + q.declined.size && !q.due.some((t) => verdicts.has(t.claim.id)))
        mark(q, unanswered.includes(q) && [...q.failed].every((o) => answering.has(o)));
  };

  /** The shortest pause among the readers the passed-over questions could go to. */
  const nextReaderIn = () => {
    const waits = passedOver.flatMap((q) => readersFor(q).map(pausedFor));
    return waits.length ? Math.max(MIN_WAIT_MS, Math.min(...waits)) : undefined;
  };

  try {
    const failedBefore = (t: Target) => unansweredClaims.has(t.claim.id);
    const questionsIn = (posts: readonly Question["post"][]) => {
      const inOrder = posts.flatMap((post) =>
        questionsOf(post.due, failedBefore)
          // Claims that no one reader may read together can each have one.
          .flatMap((due) => (readersOf(due).length ? [due] : due.map((t) => [t])))
          .map((due): Question => ({ post, due, failed: new Set(), declined: new Set() })),
      );
      return [
        ...inOrder.filter((q) => !q.due.some(failedBefore)),
        ...inOrder.filter((q) => q.due.some(failedBefore)),
      ];
    };
    planned = questionsIn(first);
    let round = planned;
    let waited = 0;
    while (round.length && !stop) {
      passedOver = [];
      for (const question of round) {
        if (!options.length) stop = SHARE_SPENT;
        // Questions asked count, not answers: a reader returning unusable replies must not turn a
        // capped run into one call per question of the whole backlog.
        else if (asked >= QUESTIONS_PER_RUN)
          stop = `asked ${QUESTIONS_PER_RUN} questions, the per-run cap`;
        else stop = (await outputStop("readers", { others: true })) ?? "";
        if (stop) break;
        // Its only readers have no tokens left today, or each of them extracted a claim in it: it
        // waits, and takes no place in the run.
        if (readersFor(question).length) await read(question);
      }
      const pause = stop ? undefined : nextReaderIn();
      if (pause === undefined || waited + pause > COOLDOWN_WAIT_MS) break;
      waited += pause;
      // What is paid for is stored before the wait, not after it.
      if (questionsUnwritten) await write();
      await new Promise((r) => setTimeout(r, pause));
      round = passedOver;
    }
    leftUnread = [...passedOver, ...declined];
    leftUnanswered = [...unanswered];
    // The verified claims, with what the run has left: each asked once, no waiting for a reader.
    if (!stop) {
      const verified = questionsIn(verifiedDue);
      planned = [...planned, ...verified];
      for (const question of verified) {
        if (!options.length || asked >= QUESTIONS_PER_RUN) break;
        if (await outputStop("readers", { part: VERIFIED_CEILING_SHARE })) break;
        if (readersFor(question).length) await read(question);
      }
    }
    if (!stop && spentProviders.size)
      stop = `${[...spentProviders].join(", ")}: ${SHARE_SPENT}; the other readers went on`;
  } finally {
    markUnanswered();
    // Whatever stopped the loop, the verdicts already paid for are written.
    await write();
    // Once a run, since the cap on new holds is per run.
    await stampHolds(drones);
  }

  const all = [...verdicts.values()];
  const count = (v: ClaimEntailment["verdict"]) => all.filter((e) => e.verdict === v).length;
  const answered = (p: (typeof waiting)[number]) => p.due.filter((t) => verdicts.has(t.claim.id));
  // Posts nothing was read of, each counted once.
  const unread = (list: readonly Question[]) =>
    new Set(
      list.filter((q) => !q.post.due.some((t) => verdicts.has(t.claim.id))).map((q) => q.post.id),
    );
  const noAnswer = unread(leftUnanswered);
  const noReader = [...unread(leftUnread)].filter((id) => !noAnswer.has(id)).length;
  const verifiedLeft = verifiedDue
    .flatMap((p) => p.due)
    .filter((t) => !verdicts.has(t.claim.id)).length;
  const notes = [
    noAnswer.size ? `${noAnswer.size} post(s) got no answer` : "",
    noReader ? `${noReader} found no reader free or willing` : "",
    resting.size ? `${resting.size} rest a day after a question no reader answered` : "",
    verifiedLeft ? `${verifiedLeft} verified claim(s) wait to be read` : "",
  ].filter(Boolean);
  return {
    ran: true,
    reason: [
      stop ||
        (later
          ? `tried every new post that was due; ${later} to read again wait for a later run`
          : first.length + verifiedDue.length
            ? "tried every post that was due"
            : "nothing due"),
      ...notes,
    ].join("; "),
    posts: first.filter((p) => answered(p).length).length,
    verifiedPosts: verifiedDue.filter((p) => answered(p).length).length,
    claims: all.length,
    supported: count("supported"),
    // Opposed the claim, however it said so; the two kinds are also reported apart.
    unsupported: count("contradicted") + count("not_found") + count("unsupported"),
    contradicted: count("contradicted"),
    notFound: count("not_found"),
    uncertain: count("uncertain"),
    deferred: new Set([
      ...resting,
      ...waiting.filter((p) => answered(p).length < p.due.length).map((p) => p.id),
    ]).size,
    unanswered: noAnswer.size,
    noReader,
    tokens,
  };
}

/**
 * Append each reading to the history of the audit items it is about, after the draw. Only items
 * frozen with the same claim fingerprint receive it: a reading of the claim as it is now says
 * nothing about an item drawn when the claim was different. `at_draw` rows are written by the
 * draw itself (audit.server.ts) and never here, so a later reading cannot pose as one.
 */
async function appendAuditHistory(
  verdicts: ReadonlyMap<string, ClaimEntailment>,
  postTexts: ReadonlyMap<string, string>,
): Promise<void> {
  const ids = [...verdicts.keys()];
  if (!ids.length) return;
  const audit = serverServices().audit;
  const items = await audit.fingerprintedItems(ids);
  const rows = items.flatMap((item) => {
    const e = verdicts.get(item.claim_id);
    if (!e || e.claimFingerprint !== item.claim_fingerprint) return [];
    return [
      readerRow(item.id, e, "after_draw", {
        postText: postTexts.get(item.claim_id) ?? "",
        answeredAt: item.answered_at,
      }),
    ];
  });
  await audit.appendReaderRows(rows);
}

/**
 * Re-stamp the reader's vote on every claim from the controls' current strata, write the entries
 * it changed, and record each claim whose grade moved. Best effort: a failure leaves the votes as
 * they were, which the next run corrects.
 */
export async function stampVotes(drones: LocalDroneRepository): Promise<void> {
  try {
    const enabled = autonomySwitchEnabled("ai_verifier_vote");
    const strata = enabled
      ? controlStrata(await serverServices().verification.controlVerdicts(ENTAILMENT_VERSION))
      : [];
    // The challenger's standing, per model family, from its own true controls (challenger.ts).
    const challengerOn = autonomySwitchEnabled("ai_challenger");
    const challenger = {
      enabled: challengerOn,
      strata: challengerOn
        ? challengerStrata(
            await serverServices().verification.challengerVerdicts(ENTAILMENT_VERSION),
          )
        : new Map(),
    };
    const changes: ReturnType<typeof stampReaderVotes>["changes"] = [];
    for (const d of drones.list()) {
      const stamped = stampReaderVotes(d, strata, enabled, challenger);
      if (stamped.drone === d) continue;
      changes.push(...stamped.changes);
      drones.upsert(
        stamped.drone,
        (fresh) => stampReaderVotes(fresh, strata, enabled, challenger).drone,
      );
    }
    await drones.flush();
    for (const c of changes) {
      const applied = c.action === "applied";
      const where = `${c.stratum.family}/${c.stratum.language}`;
      await recordAutonomyEvent(
        c.vote === "objection"
          ? {
              action: applied ? "entailment_objection_applied" : "entailment_objection_unapplied",
              actor: "verification:ai",
              actorKind: "verifier",
              targetCollection: "drones",
              targetId: `${c.droneId}/${c.specKey}/${c.claimId}`,
              category: `${c.stratum.family}:${c.stratum.language}`,
              before: { counted: applied, source: c.source },
              after: {
                counted: !applied,
                ...(c.span ? { span: c.span } : {}),
                ...(c.by ? { by: c.by } : {}),
              },
              reason: applied
                ? c.by === "challenger"
                  ? `${c.droneName}: the second reader contradicted the claim, quoting the post, and a challenger of another model family read it blind and contradicted it too; the challenger's true controls in ${where} are within budget; the claim is shown but no longer counted`
                  : `${c.droneName}: the second reader contradicted the claim, quoting the post, and its true controls in ${where} are within budget; the claim is shown but no longer counted`
                : `${c.droneName}: the objection in ${where} was taken back (the controls behind it over budget or too few, the challenge stale, or a switch off); the claim counts again`,
              reversible: true,
            }
          : {
              action: applied ? "entailment_vote_applied" : "entailment_vote_unapplied",
              actor: "verification:ai",
              actorKind: "verifier",
              targetCollection: "drones",
              targetId: `${c.droneId}/${c.specKey}/${c.claimId}`,
              category: `${c.stratum.family}:${c.stratum.language}`,
              before: { grade: applied ? "unconfirmed" : "confirmed", source: c.source },
              after: { grade: applied ? "confirmed" : "unconfirmed" },
              reason: applied
                ? `${c.droneName}: the second reader found the claim in the post, and its controls in ${where} are within budget`
                : `${c.droneName}: the second reader's vote in ${where} was taken back (controls over budget, too few, or AI_VERIFIER_VOTE=off)`,
              reversible: true,
            },
      );
    }
  } catch (e) {
    console.warn("[verification:ai] could not stamp reader votes", e);
  }
  // The image reader's vote rides on the same run, so it is re-stamped whenever this one is.
  await stampImageReaderVotes(drones);
}

/**
 * One write per entry, replayed onto the stored copy on a conflict: a verdict lands on the claim
 * it was given for, wherever that claim is now, and nowhere else.
 */
async function writeVerdicts(
  drones: LocalDroneRepository,
  verdicts: ReadonlyMap<string, ClaimEntailment>,
): Promise<void> {
  if (!verdicts.size) return;
  const apply = (d: Drone): Drone => {
    let changed = false;
    const specs = d.specs.map((s) => {
      let specChanged = false;
      const claims = s.claims.map((c) => {
        const v = c.id ? verdicts.get(c.id) : undefined;
        if (!v) return c;
        specChanged = changed = true;
        return { ...c, entailment: v };
      });
      return specChanged ? { ...s, claims } : s;
    });
    return changed ? { ...d, specs } : d;
  };
  const failures: string[] = [];
  const off = drones.onStorageError((m) => failures.push(m));
  try {
    for (const d of drones.list()) {
      const next = apply(d);
      if (next !== d) drones.upsert(next, apply);
    }
    await drones.flush();
  } finally {
    off();
  }
  if (failures.length)
    throw new Error(`${failures.length} write(s) failed: ${failures.slice(0, 3).join("; ")}`);
}

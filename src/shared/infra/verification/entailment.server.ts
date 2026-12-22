import { challengerStrata } from "@/entities/drone/challenger";
import { parseModelJson } from "@/shared/infra/model-json";
import {
  ENTAILMENT_VERSION,
  extractorModels,
  entailmentPrompt,
  entailmentQuestion,
  independentReader,
  lostQuote,
  needsEntailment,
  readEntailmentReply,
  readingOrder,
  textHash,
  toEntailment,
  type EntailmentQuestion,
  type ReaderOption,
  type ReadingGain,
} from "@/entities/drone/entailment";
import { ANALYST_SOURCE } from "@/entities/drone/claim-review";
import { catalogNames } from "@/entities/drone/catalog-names";
import type { ClaimEntailment, Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { SecondReaderRun, TokenUsageToday } from "@/shared/contracts/verification";
import type { AiPurpose } from "@/shared/contracts/ai-usage-repo";
import { chatCompletionOnce } from "@/shared/infra/ai-proxy.server";
import { getAvailableProviders, getProviderModel } from "@/shared/infra/ai-providers";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  claimFingerprint,
  readerInputHash,
  readerRow,
} from "@/shared/infra/verification/audit-freeze.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { isHeadlineSpec } from "@/entities/drone/headline-figure";
import { claimStratum, stampReaderVotes } from "@/entities/drone/reader-vote";
import { controlStrata } from "@/entities/drone/verifier-controls";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { stampImageReaderVotes } from "@/shared/infra/verification/image-vote.server";

/**
 * The second reader on the server (plan §4.3, step 5; §9 Phase 2, step 3): for each post, one call
 * to a model that extracted none of its claims, asking which of them the post states.
 *
 * The answers land on `SpecClaim.entailment`; the deterministic state does not change. The reader
 * holds a vote where its injected controls earn it (reader-vote.ts): every run re-stamps
 * `entailment.vote` from the controls' strata, and a "supported" with a vote confirms an uncertain
 * claim in consensus; where its true controls earn an objection, a "contradicted" that quotes the
 * post takes an uncertain claim out of the count. Each grade a vote moves is written to the ledger.
 *
 * Which claims: those the deterministic checks left uncertain, which is where a second reader can
 * add something, and every claim a person has audited, which is what the reader is measured on.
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

/** Plan §14, set by the project owner. Overridable for a self-hosted model with no such cost. */
export const CEILING = {
  input: positiveFromEnv("VERIFIER_DAILY_INPUT_TOKENS", 8_000_000),
  output: positiveFromEnv("VERIFIER_DAILY_OUTPUT_TOKENS", 800_000),
};
/**
 * The purposes the ceiling covers: the reader now, the challenger when it exists, the verifier
 * controls, which spend the same reader's tokens and must not get a ceiling of their own, and the
 * system review (identity:review), which reads with the same providers, and the AI brake on
 * identity decisions (identity:jury).
 */
const BUDGETED = ["verifier", "challenger", "controls", "identity", "jury", "relevance"];
/** Posts read per run: the backlog spreads over a few hourly runs instead of one long one. */
const POSTS_PER_RUN = positiveFromEnv("VERIFIER_POSTS_PER_RUN", 40);
/**
 * Of those, the posts read again only because an earlier answer was lost to its quote (119 on
 * 2026-12-22, one call each, about 3,200 weighted output tokens): 48 a day, so the repair takes
 * days and about 2 % of the provider account's daily allowance.
 */
const REREAD_POSTS_PER_RUN = 2;
/**
 * Places a run gives audited claims before the rest: they are what the reader is measured on, but
 * a change to many of them at once may not keep every unread claim waiting.
 */
const AUDITED_POSTS_PER_RUN = Math.ceil(POSTS_PER_RUN / 2);
/** Posts answered between writes: what a restart in the middle of a run can lose. */
const POSTS_PER_WRITE = 5;
/** A reasoning model's thinking counts as output, so a call is budgeted at this before it runs. */
export const OUTPUT_RESERVE = 2500;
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

export async function usedToday(): Promise<{ input: number; output: number }> {
  return await serverServices().verification.usedToday(BUDGETED);
}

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

/** Today's spend against the ceiling, for the Autonomy page. */
export async function tokenUsageToday(): Promise<TokenUsageToday> {
  // Without a database the repository reports nothing spent.
  const used = await usedToday();
  return { ...used, ceiling: CEILING };
}

/** What one call to one reader came to: an answer, or a reason it gave none. */
type Attempt =
  | { ok: true; content: string; usage?: { input: number; output: number } }
  | { ok: false; outage: boolean; error?: string };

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
    });
    return res.ok
      ? { ok: true, content: res.content, ...(res.usage ? { usage: res.usage } : {}) }
      : { ok: false, outage: res.outage === true, error: res.error };
  } catch (e) {
    console.warn(`[verification:ai] ${reader.provider} threw`, e);
    return { ok: false, outage: false, error: String((e as Error)?.message ?? e) };
  }
}

export async function runEntailment(): Promise<SecondReaderRun> {
  const empty = {
    posts: 0,
    claims: 0,
    supported: 0,
    unsupported: 0,
    contradicted: 0,
    notFound: 0,
    uncertain: 0,
    deferred: 0,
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
    return { ran: false, reason: "AI_VERIFIER=off", ...empty, tokens };
  }
  const options = readerOptions();
  if (!options.length) {
    await stampVotes(drones);
    return { ran: false, reason: "no AI provider configured", ...empty, tokens };
  }

  const audited = new Set(await audit.auditedClaimIdsExceptControls());

  // Every candidate claim, grouped by the post it came from.
  const byPost = new Map<string, Target[]>();
  for (const drone of drones.list())
    for (const spec of drone.specs)
      for (const claim of spec.claims) {
        if (!claim.id || !claim.sourceId || !isMachineClaim(claim)) continue;
        const wanted = audited.has(claim.id) || claim.verification?.state === "uncertain";
        if (!wanted) continue;
        const list = byPost.get(claim.sourceId) ?? [];
        list.push({
          drone,
          claim: claim as SpecClaim & { id: string },
          spec,
          attribute: spec.label,
        });
        byPost.set(claim.sourceId, list);
      }
  const ids = [...byPost.keys()];
  const posts = new Map(
    ids.length
      ? (await verification.postTexts(ids)).flatMap((r) => (r.text ? [[r.id, r] as const] : []))
      : [],
  );
  // Only what still needs reading against the post as it stands.
  const waiting = [...byPost.entries()].flatMap(([id, targets]) => {
    const post = posts.get(id);
    if (!post?.text) return [];
    const text = post.text;
    const hash = textHash(text);
    // A reading is only current for the claim it was given on: a changed figure under an
    // unchanged post is read again, and so is a reading that never recorded the claim.
    const stale = targets.filter((t) =>
      needsEntailment(t.claim, hash, claimFingerprint(t.drone, t.spec, t.claim, text), text.length),
    );
    const due = targets.filter((t) => stale.includes(t) || lostQuote(t.claim));
    if (!due.length) return [];
    const unread = due.filter((t) => !t.claim.entailment);
    const gain: ReadingGain = unread.some((t) => isHeadlineSpec(t.drone, t.spec))
      ? "headline"
      : unread.length
        ? "new"
        : "changed";
    return [
      {
        id,
        text: post.text,
        at: +post.created_at,
        hash,
        due,
        again: !stale.length,
        audited: due.some((t) => audited.has(t.claim.id)),
        gain,
      },
    ];
  });
  const queue = readingOrder(waiting, {
    auditedPerRun: AUDITED_POSTS_PER_RUN,
    againPerRun: REREAD_POSTS_PER_RUN,
    turn: Math.floor(Date.now() / 3_600_000),
  });
  const later = waiting.length - queue.length;

  const verdicts = new Map<string, ClaimEntailment>();
  const postTexts = new Map<string, string>();
  // Answers paid for and not yet stored. A run takes up to twenty minutes and a restart ends it
  // without the `finally`, so they are written every few posts, not once at the end.
  let unwritten = new Map<string, ClaimEntailment>();
  let postsUnwritten = 0;
  const write = async () => {
    const batch = unwritten;
    await writeVerdicts(drones, batch);
    // Not written twice, and kept for the last write when this one failed.
    unwritten = new Map();
    postsUnwritten = 0;
    await appendAuditHistory(batch, postTexts);
  };
  let attempted = 0;
  let stop = "";
  try {
    for (const post of queue) {
      // Attempts count, not answers: a reader returning unusable replies must not turn a capped
      // run into one call per post of the whole backlog.
      if (attempted >= POSTS_PER_RUN) {
        stop = `tried ${POSTS_PER_RUN} posts, the per-run cap`;
        break;
      }
      // entailmentQuestion uses the clean reading, not the raw clipping: a fragment like "ssia
      // Developing 800km/h" made the reader say "unsupported" for a figure the post plainly states.
      const questions: EntailmentQuestion[] = post.due.map((t, i) =>
        entailmentQuestion(String(i + 1), t.drone, t.spec, t.claim),
      );
      const { system, prompt, truncated } = entailmentPrompt(post.text, questions);
      const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
      const used = await usedToday();
      if (used.input + estimate > CEILING.input || used.output + OUTPUT_RESERVE > CEILING.output) {
        stop = `daily token ceiling reached (${used.input} input, ${used.output} output today)`;
        break;
      }
      attempted++;
      const extractors = new Set(post.due.flatMap((t) => extractorModels(t.claim)));
      // A failed reader moves the post to the next independent one, never to a model that
      // extracted it.
      let remaining = options;
      for (;;) {
        const reader = independentReader(remaining, extractors);
        if (!reader) break;
        remaining = remaining.filter((o) => o !== reader);
        const res = await ask(reader, system, prompt);
        if (!res.ok) {
          // A refusal (rate limit, auth, outage) cost nothing; any other failure may have been a
          // reply that was paid for and unusable, so the prompt is counted against the ceiling.
          if (!res.outage) {
            await recordUsage("verifier", { input: estimate, output: 0 });
            tokens.input += estimate;
          }
          continue;
        }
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
        post.due.forEach((t, i) => {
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
        });
        if (++postsUnwritten >= POSTS_PER_WRITE) await write();
        break;
      }
    }
  } finally {
    // Whatever stopped the loop, the verdicts already paid for are written.
    await write();
    await stampVotes(drones);
  }

  const all = [...verdicts.values()];
  const count = (v: ClaimEntailment["verdict"]) => all.filter((e) => e.verdict === v).length;
  const answeredPosts = new Set(
    queue.filter((p) => p.due.some((t) => verdicts.has(t.claim.id))).map((p) => p.id),
  ).size;
  return {
    ran: true,
    reason:
      stop ||
      (later
        ? `tried every new post that was due; ${later} to read again wait for a later run`
        : queue.length
          ? "tried every post that was due"
          : "nothing due"),
    posts: answeredPosts,
    claims: all.length,
    supported: count("supported"),
    // Opposed the claim, however it said so; the two kinds are also reported apart.
    unsupported: count("contradicted") + count("not_found") + count("unsupported"),
    contradicted: count("contradicted"),
    notFound: count("not_found"),
    uncertain: count("uncertain"),
    deferred: waiting.length - answeredPosts,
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

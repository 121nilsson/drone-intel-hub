import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import {
  CHALLENGER_CONTROL_KIND,
  challengerFor,
  challengerStrata,
  excludedFamilies,
  needsChallenge,
} from "@/entities/drone/challenger";
import { cleanReading } from "@/entities/drone/claim-reading";
import {
  ENTAILMENT_VERSION,
  entailmentPrompt,
  entailmentQuestion,
  extractorModels,
  readEntailmentReply,
  type ReaderOption,
} from "@/entities/drone/entailment";
import { modelFamily } from "@/entities/drone/identity-jury";
import type { ClaimChallenge, Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { controlCandidates } from "@/entities/drone/verifier-controls";
import type { ChallengerStatus } from "@/shared/contracts/challenger-report";
import { getAvailableProviders, getProviderModel } from "@/shared/infra/ai-providers";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { parseModelJson } from "@/shared/infra/model-json";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { claimFingerprint } from "@/shared/infra/verification/audit-freeze.server";
import {
  CHARS_PER_TOKEN,
  ask,
  readerOptions,
  recordUsage,
  stampVotes,
} from "@/shared/infra/verification/entailment.server";
import { outputStop } from "@/shared/infra/loop-budget.server";

/**
 * The challenger's hourly run (entities/drone/challenger.ts): it reads, blind, the posts whose
 * claims the second reader contradicted without an objection of its own, and answers true controls
 * of its own so that its "contradicted" can earn a say. What it writes is the reading
 * (`ClaimEntailment.challenge`) and its controls; whether a challenge takes a claim out of the
 * count is decided by the stamping every verification:ai run does (and this run, at its end), from
 * the challenger's own record. Budgeted under the readers' daily ceiling, as "challenger".
 */

export const CHALLENGE_POSTS_PER_RUN = 15;
export const CHALLENGER_CONTROLS_PER_RUN = 10;

export interface ChallengerRun {
  ran: boolean;
  reason: string;
  posts: number;
  claims: number;
  contradicted: number;
  supported: number;
  other: number;
  /** Posts no configured model could challenge: every family was the reader's or an extractor's. */
  noChallenger: number;
  controls: number;
  /** Stopped by something other than the per-run cap, with posts waiting. */
  cutShort?: boolean;
  tokens: { input: number; output: number };
}

/**
 * Who may challenge: CHALLENGER_READERS ("provider:model,provider:model"), else the readers the
 * second reader may use and the deeprelay tier models (the jury's pair), in that order. A model's
 * family decides whether it may challenge a given claim, so a long list is cheap insurance.
 */
export function challengerOptions(): ReaderOption[] {
  const available = getAvailableProviders();
  const configured = process.env["CHALLENGER_READERS"]?.trim();
  const listed: ReaderOption[] = configured
    ? configured.split(",").flatMap((entry) => {
        const at = entry.indexOf(":");
        const provider = entry.slice(0, at).trim();
        const model = entry.slice(at + 1).trim();
        return at > 0 && model && available.some((p) => p.name === provider)
          ? [{ provider, model }]
          : [];
      })
    : [
        ...readerOptions(),
        ...available
          .filter((p) => p.name === "deeprelay")
          .flatMap((p) => [
            { provider: p.name, model: getProviderModel(p, "tier1") },
            { provider: p.name, model: getProviderModel(p, "tier2") },
          ]),
      ];
  const seen = new Set<string>();
  return listed.filter((o) => {
    const k = `${o.provider}:${o.model}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

interface Target {
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim & { id: string };
}

const empty = (reason: string): ChallengerRun => ({
  ran: false,
  reason,
  posts: 0,
  claims: 0,
  contradicted: 0,
  supported: 0,
  other: 0,
  noChallenger: 0,
  controls: 0,
  tokens: { input: 0, output: 0 },
});

export async function runChallenger(): Promise<ChallengerRun> {
  const { backend, verification } = serverServices();
  if (!backend.capabilities.sql) return empty("no database configured");
  if (!autonomySwitchEnabled("ai_challenger")) return empty("AI_CHALLENGER=off");
  let options = challengerOptions();
  if (!options.length) return empty("no AI provider configured");

  const drones = new LocalDroneRepository();
  await drones.attach(await backend.documents());
  const report: ChallengerRun = { ...empty(""), ran: true };

  // Claims to challenge, grouped by their post.
  const byPost = new Map<string, Target[]>();
  for (const drone of drones.list())
    for (const spec of drone.specs)
      for (const claim of spec.claims) {
        if (!claim.sourceId || !needsChallenge(claim)) continue;
        const list = byPost.get(claim.sourceId) ?? [];
        list.push({ drone, spec, claim: claim as SpecClaim & { id: string } });
        byPost.set(claim.sourceId, list);
      }
  const ids = [...byPost.keys()];
  const posts = new Map(
    ids.length
      ? (await verification.postTexts(ids)).flatMap((r) => (r.text ? [[r.id, r] as const] : []))
      : [],
  );
  const queue = [...byPost.entries()]
    .flatMap(([id, targets]) => {
      const post = posts.get(id);
      const text = post?.text;
      if (!post || !text) return [];
      // Only a reading of the claim as it stands is challenged; a changed claim is read again by
      // the reader first.
      const due = targets.filter(
        (t) =>
          claimFingerprint(t.drone, t.spec, t.claim, text) === t.claim.entailment?.claimFingerprint,
      );
      return due.length ? [{ id, text, at: +post.created_at, due }] : [];
    })
    .sort((a, b) => b.at - a.at);

  const challenges = new Map<string, ClaimChallenge>();
  const used = new Map<string, number>();
  let stop = "";
  for (const post of queue) {
    if (report.posts >= CHALLENGE_POSTS_PER_RUN) {
      stop = `challenged ${CHALLENGE_POSTS_PER_RUN} posts, the per-run cap`;
      break;
    }
    const excluded = new Set(post.due.flatMap((t) => [...excludedFamilies(t.claim)]));
    if (!options.length) {
      stop = SHARE_SPENT;
      break;
    }
    let remaining = options.filter((o) => !excluded.has(modelFamily(o.model)));
    if (!remaining.length) {
      report.noChallenger++;
      continue;
    }
    const questions = post.due.map((t, i) =>
      entailmentQuestion(String(i + 1), t.drone, t.spec, t.claim),
    );
    const { system, prompt, truncated } = entailmentPrompt(post.text, questions);
    const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
    const spentUp = await outputStop("readers", { others: true });
    if (spentUp) {
      stop = spentUp;
      break;
    }
    report.posts++;
    for (;;) {
      const challenger = challengerFor(remaining, excluded);
      if (!challenger) break;
      remaining = remaining.filter((o) => o !== challenger);
      const res = await ask(challenger, system, prompt, "challenge");
      if (!res.ok) {
        // Not asked again in this run; the other challengers go on.
        if (res.loopSpent) options = options.filter((o) => o.provider !== challenger.provider);
        if (!res.outage) await recordUsage("challenger", { input: estimate, output: 0 });
        continue;
      }
      const spent = res.usage ?? {
        input: estimate,
        output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
      };
      await recordUsage("challenger", spent);
      report.tokens.input += spent.input;
      report.tokens.output += spent.output;
      const answers = readEntailmentReply(
        parseModelJson(res.content),
        questions.map((q) => q.ref),
        post.text,
        truncated,
      );
      const at = new Date().toISOString();
      post.due.forEach((t, i) => {
        const a = answers.get(String(i + 1))!;
        challenges.set(t.claim.id, {
          verdict: a.verdict,
          ...(a.span ? { span: a.span } : {}),
          provider: challenger.provider,
          model: challenger.model,
          at,
          ...(t.claim.entailment?.claimFingerprint
            ? { claimFingerprint: t.claim.entailment.claimFingerprint }
            : {}),
        });
        report.claims++;
        if (a.verdict === "contradicted") report.contradicted++;
        else if (a.verdict === "supported") report.supported++;
        else report.other++;
      });
      const k = `${challenger.provider}:${challenger.model}`;
      used.set(k, (used.get(k) ?? 0) + post.due.length);
      break;
    }
  }

  // A challenge lands on the claim it was given for, and only while that reading stands.
  if (challenges.size) {
    const apply = (d: Drone): Drone => {
      let changed = false;
      const specs = d.specs.map((s) => {
        let specChanged = false;
        const claims = s.claims.map((c) => {
          const ch = c.id ? challenges.get(c.id) : undefined;
          if (!ch || !c.entailment || c.entailment.claimFingerprint !== ch.claimFingerprint)
            return c;
          specChanged = changed = true;
          return { ...c, entailment: { ...c.entailment, challenge: ch } };
        });
        return specChanged ? { ...s, claims } : s;
      });
      return changed ? { ...d, specs } : d;
    };
    for (const d of drones.list()) {
      const next = apply(d);
      if (next !== d) drones.upsert(next, apply);
    }
    await drones.flush();
  }

  // Its own true controls, for the challenger that served most claims this run, else the first
  // that is not the second reader's family: the record its objections are weighed by.
  const busiest = [...used.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const readerFamily = readerOptions()[0] ? modelFamily(readerOptions()[0]!.model) : undefined;
  const target =
    options.find((o) => `${o.provider}:${o.model}` === busiest) ??
    challengerFor(options, new Set(readerFamily ? [readerFamily] : []));
  if (target && !stop) report.controls = await askControls(drones, target, report);

  // The stamping applies what the challenges and the record now say, at once.
  await stampVotes(drones);

  // A few posts every model of another family has written wait quietly; a run's worth of them means
  // that no challenger is set up.
  const barred = report.noChallenger >= CHALLENGE_POSTS_PER_RUN;
  if (!report.claims && (stop ? queue.length : report.posts || barred)) report.cutShort = true;
  report.reason =
    (report.posts && !report.claims
      ? `no challenger answered about any of ${report.posts} post(s)${stop ? `; ${stop}` : ""}`
      : stop) ||
    (queue.length
      ? `challenged every post that was due${report.noChallenger ? ` but ${report.noChallenger} with no model of another family` : ""}`
      : "nothing to challenge");
  return report;
}

/**
 * Up to CHALLENGER_CONTROLS_PER_RUN verified claims, unaltered, put to the challenger through the
 * same question a real one is: a "contradicted" is a false objection. Claims the challenger's
 * family extracted are left out, as a challenge would leave them; the strata with the fewest of
 * its answers go first.
 */
async function askControls(
  drones: LocalDroneRepository,
  challenger: ReaderOption,
  report: ChallengerRun,
): Promise<number> {
  const { verification } = serverServices();
  const family = modelFamily(challenger.model);
  const asked = new Set(
    await verification.askedClaimIds(ENTAILMENT_VERSION, CHALLENGER_CONTROL_KIND),
  );
  const all = drones.list();
  // Candidates are verified claims with a passing unit check (verifier-controls.ts).
  const first = controlCandidates(all, asked).filter(
    (c) => !extractorModels(c.claim).some((m) => modelFamily(m) === family),
  );
  const sourceIds = [...new Set(first.map((c) => c.claim.sourceId))].slice(0, 200);
  const texts = new Map(
    sourceIds.length
      ? (await verification.postTexts(sourceIds)).flatMap((r) =>
          r.text ? [[r.id, r.text] as const] : [],
        )
      : [],
  );
  const counts = new Map<string, number>();
  for (const r of await verification.challengerVerdicts(ENTAILMENT_VERSION)) {
    if (!r.model || modelFamily(r.model) !== family) continue;
    const k = `${r.family ?? ""}|${r.language ?? ""}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const usedPosts = new Set<string>();
  const picks = controlCandidates(all, asked, texts)
    .filter(
      (c) =>
        texts.has(c.claim.sourceId) &&
        !extractorModels(c.claim).some((m) => modelFamily(m) === family),
    )
    .sort(
      (a, b) =>
        (counts.get(`${a.family}|${a.language}`) ?? 0) -
        (counts.get(`${b.family}|${b.language}`) ?? 0),
    )
    .filter((c) => {
      if (usedPosts.has(c.claim.sourceId)) return false;
      usedPosts.add(c.claim.sourceId);
      return true;
    })
    .slice(0, CHALLENGER_CONTROLS_PER_RUN);

  let n = 0;
  for (const c of picks) {
    const text = texts.get(c.claim.sourceId)!;
    const question = entailmentQuestion("1", c.drone, c.spec, c.claim);
    const { system, prompt, truncated } = entailmentPrompt(text, [question]);
    const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
    if (await outputStop("readers", { others: true })) break;
    const res = await ask(challenger, system, prompt, "challenge");
    if (!res.ok) {
      if (res.loopSpent) break;
      if (!res.outage) await recordUsage("challenger", { input: estimate, output: 0 });
      continue;
    }
    const spent = res.usage ?? {
      input: estimate,
      output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
    };
    await recordUsage("challenger", spent);
    report.tokens.input += spent.input;
    report.tokens.output += spent.output;
    const answer = readEntailmentReply(parseModelJson(res.content), ["1"], text, truncated).get(
      "1",
    )!;
    const reading = cleanReading(c.spec, c.claim);
    await verification.recordControl({
      kind: CHALLENGER_CONTROL_KIND,
      claimId: c.claim.id,
      droneId: c.drone.id,
      specKey: c.spec.key,
      family: c.family,
      language: c.language,
      sourceId: c.claim.sourceId,
      trueValue: reading,
      alteredValue: reading,
      askedDroneId: null,
      verdict: answer.verdict,
      span: answer.span ?? null,
      provider: challenger.provider,
      model: challenger.model,
      entailmentVersion: ENTAILMENT_VERSION,
    });
    n++;
  }
  return n;
}

/** The challenger's record, for the Autonomy page. Read-only. */
export async function challengerStatus(): Promise<ChallengerStatus> {
  const { backend, verification } = serverServices();
  const options = challengerOptions().map((o) => `${o.provider}:${o.model}`);
  const families = [
    ...challengerStrata(await verification.challengerVerdicts(ENTAILMENT_VERSION)),
  ].map(([family, strata]) => ({ family, strata }));
  const status: ChallengerStatus = {
    options,
    families,
    challenged: 0,
    contradicted: 0,
    backed: 0,
    waiting: 0,
  };
  if (!backend.capabilities.sql) return status;
  const rows = (await (await backend.documents()).load("drones")) ?? [];
  for (const { doc } of rows)
    for (const spec of doc.specs)
      for (const c of spec.claims) {
        const e = c.entailment;
        if (!e) continue;
        if (needsChallenge(c)) status.waiting++;
        if (e.challenge && e.challenge.claimFingerprint === e.claimFingerprint) {
          status.challenged++;
          if (e.challenge.verdict === "contradicted") status.contradicted++;
        }
        if (e.objection && e.objectionBy === "challenger") status.backed++;
      }
  return status;
}

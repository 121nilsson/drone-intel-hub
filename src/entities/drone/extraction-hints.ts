import { textLanguage } from "./audit";

/**
 * Extraction hints: a closed set of sentences the extractor may be given beside the versioned
 * system prompt, each tied to one way its figures fail the system's own checks. The system
 * decides which are on, per language, from a randomised comparison per post
 * (shared/infra/autonomy/extraction-hint-loop.server.ts). Pure.
 *
 * Closed, because a sentence in the prompt is behaviour: no model writes a hint and no post text
 * enters one, so this adds no path from a post to the prompt. A new hint is a code change.
 *
 * The comparison is per post, with both arms known. A post's arm is a hash of its text salted
 * with the hint's instance id, so it is the same on tier 1 and tier 2 and on a retry, and it is
 * stamped on the post's analysis (`HintStamp`) whichever arm it is. Half the posts of a language
 * get a hint on trial; an applied hint keeps a tenth of the posts without it for good, which is
 * what lets it be taken back when it stops helping.
 */

export type HintLanguage = "en" | "uk" | "ru";
export const HINT_LANGUAGES: readonly HintLanguage[] = ["en", "uk", "ru"];
export type HintArm = "hint" | "control";

/** What the server's extractor stamps on a post it read: its language and its arm per hint. */
export interface HintStamp {
  language: HintLanguage;
  /** Instance id → the arm this post was in. Empty when no hint was on trial or applied. */
  arms: Record<string, HintArm>;
}

export type HintSignature =
  /** A figure of the family whose unit check could not pass: no unit in the text, or a conflict. */
  | { kind: "unit_check"; family: string }
  /** The evidence brake dropped a figure of the post: its quote is not in the post. */
  | { kind: "evidence_dropped" };

export interface HintTemplate {
  id: string;
  signature: HintSignature;
  sentence: string;
}

const unitHint = (family: string, noun: string, example: string): HintTemplate => ({
  id: `unit.${family}`,
  signature: { kind: "unit_check", family },
  sentence: `For every ${noun} figure, the evidence quote must contain the number together with its unit, exactly as the report writes them (for example "${example}"). Do not convert the unit, and leave out a ${noun} figure whose unit the report does not give.`,
});

export const HINT_TEMPLATES: readonly HintTemplate[] = [
  unitHint("range", "range or distance", "up to 40 km"),
  unitHint("speed", "speed", "120 km/h"),
  unitHint("weight", "weight", "weighs 12 kg"),
  unitHint("payload", "payload or warhead", "a 5 kg warhead"),
  unitHint("altitude", "altitude", "at 3,000 m"),
  unitHint("endurance", "endurance or flight time", "up to 90 minutes"),
  {
    id: "evidence.verbatim",
    signature: { kind: "evidence_dropped" },
    sentence:
      "Copy every evidence quote character for character from the report, in the report's own language: do not translate, shorten, correct or join passages. Leave out a figure you cannot quote this way.",
  },
];

export const hintTemplate = (id: string) => HINT_TEMPLATES.find((t) => t.id === id);

/** Share of a language's posts that get a hint on trial, and one that is applied. */
export const TRIAL_SHARE = 0.5;
export const APPLIED_SHARE = 0.9;
/** A trial with no verdict is set aside after this long. */
export const TRIAL_MAX_MS = 60 * 86_400_000;
/** An applied hint is judged on the posts of this window, so an old result does not carry it. */
export const APPLIED_WINDOW_MS = 60 * 86_400_000;
/** Posts each arm needs before a trial says anything. */
export const MIN_ARM_POSTS = 100;
/** Posts the hold-out needs before it can speak against an applied hint. */
export const MIN_HOLDOUT_POSTS = 30;
/** The loop looks every day, so it asks for 1 %, as the probes' sign test does. */
export const HINT_ALPHA = 0.01;
/** A hint may not cost more than a tenth of the verified figures per post. */
export const VERIFIED_GUARD = 0.9;
/** What a signature needs to be worth a trial: posts in the language, and the share failing. */
export const MIN_TRIAL_POSTS = 100;
export const MIN_FAILING_SHARE = 0.1;
export const CHOICE_WINDOW_MS = 30 * 86_400_000;
/** Sentences a language's prompt may carry at once. */
export const MAX_APPLIED_PER_LANGUAGE = 3;

export type HintEventKind =
  "extraction_hint_trial_started" | "extraction_hint_applied" | "extraction_hint_unapplied";

export interface HintEvent {
  action: HintEventKind;
  /** The instance id. */
  targetId: string;
  at: string;
  /** `after.pipeline` of the event: the pipeline version it was written under. */
  pipeline?: string | undefined;
}

/** One run of a template in a language: a trial, and what became of it. */
export interface HintInstance {
  id: string;
  template: string;
  language: HintLanguage;
  startedAt: string;
  appliedAt?: string;
  withdrawnAt?: string;
  /** The pipeline version of its last event: a hint that ended is not tried again under it. */
  pipeline?: string;
}

export type HintPhase = "trial" | "applied" | "withdrawn" | "set_aside";

export const instanceId = (template: string, language: HintLanguage, startedAt: string) =>
  `${template}@${language}@${startedAt}`;

function parseInstance(id: string): Pick<HintInstance, "template" | "language"> | undefined {
  const [template, language] = id.split("@");
  if (!template || !hintTemplate(template)) return undefined;
  if (!(HINT_LANGUAGES as readonly string[]).includes(language ?? "")) return undefined;
  return { template, language: language as HintLanguage };
}

/** The instances the ledger's events describe. An event that names no known template is ignored. */
export function foldHints(events: readonly HintEvent[]): HintInstance[] {
  const out = new Map<string, HintInstance>();
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    const parsed = parseInstance(e.targetId);
    if (!parsed) continue;
    const seen = out.get(e.targetId);
    if (e.action === "extraction_hint_trial_started") {
      if (!seen)
        out.set(e.targetId, {
          id: e.targetId,
          ...parsed,
          startedAt: e.at,
          ...(e.pipeline ? { pipeline: e.pipeline } : {}),
        });
      continue;
    }
    if (!seen) continue;
    if (e.action === "extraction_hint_applied" && !seen.appliedAt && !seen.withdrawnAt)
      out.set(e.targetId, {
        ...seen,
        appliedAt: e.at,
        ...(e.pipeline ? { pipeline: e.pipeline } : {}),
      });
    if (e.action === "extraction_hint_unapplied" && seen.appliedAt && !seen.withdrawnAt)
      out.set(e.targetId, {
        ...seen,
        withdrawnAt: e.at,
        ...(e.pipeline ? { pipeline: e.pipeline } : {}),
      });
  }
  return [...out.values()];
}

export function hintPhase(i: HintInstance, now: number): HintPhase {
  if (i.withdrawnAt) return "withdrawn";
  if (i.appliedAt) return "applied";
  return now - Date.parse(i.startedAt) < TRIAL_MAX_MS ? "trial" : "set_aside";
}

/** FNV-1a, as a share in [0, 1). Stable, not a security hash. */
function bucket(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h / 4294967296;
}

/** The arm a post is in for one instance: the same for the same text, whoever asks. */
export const hintArm = (instance: string, raw: string, share: number): HintArm =>
  bucket(`${instance}\n${raw}`) < share ? "hint" : "control";

export interface HintsForPost {
  /** What goes in the user part of the prompt, before the catalogue shortlist; "" for none. */
  text: string;
  stamp: HintStamp;
}

/**
 * The hints one post gets, and its stamp. Undefined for a post in a language no hint is measured
 * in. `probe` is the known-answer probes' reading: the applied hints, all of them and on every
 * post, and never one on trial, so a probe grades the chain most posts are read by.
 */
export function hintsFor(
  instances: readonly HintInstance[],
  raw: string,
  now: number,
  opts: { probe?: boolean } = {},
): HintsForPost | undefined {
  const language = textLanguage(raw);
  if (language === "other") return undefined;
  const arms: Record<string, HintArm> = {};
  const sentences: string[] = [];
  for (const i of instances) {
    if (i.language !== language) continue;
    const phase = hintPhase(i, now);
    if (phase !== "trial" && phase !== "applied") continue;
    if (opts.probe && phase === "trial") continue;
    const arm = opts.probe
      ? "hint"
      : hintArm(i.id, raw, phase === "trial" ? TRIAL_SHARE : APPLIED_SHARE);
    arms[i.id] = arm;
    const sentence = hintTemplate(i.template)?.sentence;
    if (arm === "hint" && sentence) sentences.push(sentence);
  }
  return {
    text: sentences.length
      ? `Extraction notes:\n${sentences.map((s) => `- ${s}`).join("\n")}\n\n`
      : "",
    stamp: { language, arms },
  };
}

/** What the loop knows of one post a model read: its stamp and how its figures fared. */
export interface HintPost {
  analyzedAt: string;
  stamp: HintStamp;
  /** The evidence brake dropped at least one of its figures. */
  dropped: boolean;
  /** Figures of the post the checks verified. */
  verified: number;
  /** Attribute families with a figure whose unit check was applicable and did not pass. */
  unitFailures: ReadonlySet<string>;
}

export const showsSignature = (post: HintPost, signature: HintSignature) =>
  signature.kind === "evidence_dropped" ? post.dropped : post.unitFailures.has(signature.family);

export interface ArmTally {
  posts: number;
  failing: number;
  verified: number;
}

/** Both arms of an instance, over the posts read from `since` on. */
export function armTallies(
  posts: readonly HintPost[],
  instance: HintInstance,
  since: number,
): Record<HintArm, ArmTally> {
  const out: Record<HintArm, ArmTally> = {
    hint: { posts: 0, failing: 0, verified: 0 },
    control: { posts: 0, failing: 0, verified: 0 },
  };
  const signature = hintTemplate(instance.template)?.signature;
  if (!signature) return out;
  for (const p of posts) {
    const arm = p.stamp.arms[instance.id];
    if (!arm || Date.parse(p.analyzedAt) < since) continue;
    out[arm].posts++;
    out[arm].verified += p.verified;
    if (showsSignature(p, signature)) out[arm].failing++;
  }
  return out;
}

const logFactorials: number[] = [0];
function logFactorial(n: number): number {
  for (let i = logFactorials.length; i <= n; i++)
    logFactorials.push(logFactorials[i - 1]! + Math.log(i));
  return logFactorials[n]!;
}
const logChoose = (n: number, k: number) => logFactorial(n) - logFactorial(k) - logFactorial(n - k);

/**
 * Fisher's exact test, one-sided: the chance that group A shows `a` failures or fewer out of
 * `na`, were its failures drawn from the same pool as group B's `b` out of `nb`.
 */
export function fisherLower(a: number, na: number, b: number, nb: number): number {
  const failures = a + b;
  const total = na + nb;
  if (na <= 0 || nb <= 0 || failures <= 0) return 1;
  const denominator = logChoose(total, failures);
  let p = 0;
  for (let k = Math.max(0, failures - nb); k <= Math.min(a, na, failures); k++)
    p += Math.exp(logChoose(na, k) + logChoose(nb, failures - k) - denominator);
  return Math.min(1, p);
}

const perPost = (t: ArmTally) => (t.posts ? t.verified / t.posts : 0);

/** True when the hint arm keeps at least nine tenths of the control's verified figures per post. */
export const keepsFigures = (t: Record<HintArm, ArmTally>) =>
  perPost(t.hint) >= VERIFIED_GUARD * perPost(t.control);

export interface HintVerdict {
  /** The chance of a difference this large by luck, in the direction the verdict rests on. */
  p: number;
  reason: string;
}

const rate = (t: ArmTally) => `${t.failing} of ${t.posts}`;

/**
 * May a hint on trial be applied? Both arms need their posts, the hint arm must fail less beyond
 * chance, and it must not have got there by silencing figures. Null: not yet, or not at all.
 */
export function trialVerdict(t: Record<HintArm, ArmTally>): HintVerdict | null {
  if (t.hint.posts < MIN_ARM_POSTS || t.control.posts < MIN_ARM_POSTS) return null;
  const p = fisherLower(t.hint.failing, t.hint.posts, t.control.failing, t.control.posts);
  if (p > HINT_ALPHA || !keepsFigures(t)) return null;
  return {
    p,
    reason: `${rate(t.hint)} posts with the hint show the fault against ${rate(t.control)} without it (p = ${p.toFixed(4)}), and the hint keeps ${perPost(t.hint).toFixed(2)} verified figures a post against ${perPost(t.control).toFixed(2)}`,
  };
}

/**
 * Must an applied hint be taken back? When the posts held out do better beyond chance, or the
 * posts that get it have lost more than a tenth of their verified figures. Null: it stands.
 */
export function appliedVerdict(t: Record<HintArm, ArmTally>): HintVerdict | null {
  if (t.control.posts < MIN_HOLDOUT_POSTS || t.hint.posts < MIN_ARM_POSTS) return null;
  const p = fisherLower(t.control.failing, t.control.posts, t.hint.failing, t.hint.posts);
  if (p <= HINT_ALPHA)
    return {
      p,
      reason: `the posts held out do better: ${rate(t.control)} show the fault against ${rate(t.hint)} with the hint (p = ${p.toFixed(4)})`,
    };
  if (t.control.posts >= MIN_ARM_POSTS && !keepsFigures(t))
    return {
      p,
      reason: `the hint costs verified figures: ${perPost(t.hint).toFixed(2)} a post against ${perPost(t.control).toFixed(2)} on the posts held out`,
    };
  return null;
}

/**
 * The templates a language may not start now: one on trial or applied, and one that ended
 * (withdrawn or set aside) under this pipeline version.
 */
export function barredTemplates(
  instances: readonly HintInstance[],
  language: HintLanguage,
  now: number,
  pipeline: string,
): Set<string> {
  const out = new Set<string>();
  for (const i of instances) {
    if (i.language !== language) continue;
    const phase = hintPhase(i, now);
    if (phase === "trial" || phase === "applied" || i.pipeline === pipeline) out.add(i.template);
  }
  return out;
}

export interface TrialChoice {
  template: string;
  posts: number;
  failing: number;
}

/**
 * The fault most worth a trial in a language: the signature the largest share of its posts of
 * the last 30 days show, when at least 100 posts were read and a tenth of them show it.
 */
export function chooseTrial(
  posts: readonly HintPost[],
  language: HintLanguage,
  barred: ReadonlySet<string>,
  now: number,
): TrialChoice | null {
  const recent = posts.filter(
    (p) => p.stamp.language === language && now - Date.parse(p.analyzedAt) <= CHOICE_WINDOW_MS,
  );
  if (recent.length < MIN_TRIAL_POSTS) return null;
  let best: TrialChoice | null = null;
  for (const t of HINT_TEMPLATES) {
    if (barred.has(t.id)) continue;
    const failing = recent.filter((p) => showsSignature(p, t.signature)).length;
    if (failing / recent.length < MIN_FAILING_SHARE) continue;
    if (!best || failing > best.failing) best = { template: t.id, posts: recent.length, failing };
  }
  return best;
}

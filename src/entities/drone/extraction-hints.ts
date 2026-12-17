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
 *
 * A post whose model read failed (the heuristic's answer was kept) is stamped too, as `failed`,
 * and counts as showing the fault in its arm: a sentence that breaks the model's answer must not
 * win by losing the posts it broke.
 */

export type HintLanguage = "en" | "uk" | "ru";
export const HINT_LANGUAGES: readonly HintLanguage[] = ["en", "uk", "ru"];
export type HintArm = "hint" | "control";

/** What the server's extractor stamps on a post it read: its language and its arm per hint. */
export interface HintStamp {
  language: HintLanguage;
  /** Instance id → the arm this post was in. Empty when no hint was on trial or applied. */
  arms: Record<string, HintArm>;
  /** The model's read of the post failed and the heuristic's answer was kept. */
  failed?: true;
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

/**
 * A sentence that is changed gets a new id: an instance is known by its template id, so editing a
 * sentence in place would let a running trial carry on across the change as if nothing happened.
 */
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
/** The chance of applying a hint that does nothing, over the whole of its trial. */
export const HINT_ALPHA = 0.01;
/**
 * A trial is judged when its smaller arm reaches each of these sizes and at no other time, on
 * the posts read up to that moment, so how often the loop looks does not matter. The 1 % is
 * split over the four looks; a trial with no verdict at the last one is over.
 */
export const TRIAL_CHECKPOINTS: readonly number[] = [MIN_ARM_POSTS, 200, 400, 800];
export const CHECKPOINT_ALPHA = HINT_ALPHA / TRIAL_CHECKPOINTS.length;
/** A hint on trial may not cost more than a tenth of the verified figures per post. */
export const VERIFIED_GUARD = 0.9;
/** A hint is refused when its arm shows another fault more, at this level: refusing is the safe side. */
export const GUARD_ALPHA = 0.05;
/** What a signature needs to be worth a trial: posts in the language, and the share failing. */
export const MIN_TRIAL_POSTS = 100;
export const MIN_FAILING_SHARE = 0.1;
export const CHOICE_WINDOW_MS = 30 * 86_400_000;
/** Sentences a language's prompt may carry at once. */
export const MAX_APPLIED_PER_LANGUAGE = 3;

export type HintEventKind =
  | "extraction_hint_trial_started"
  | "extraction_hint_applied"
  | "extraction_hint_unapplied"
  | "extraction_hint_set_aside";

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
  /** A trial the loop ended without applying it. */
  setAsideAt?: string;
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
    if (e.action === "extraction_hint_set_aside" && !seen.appliedAt && !seen.setAsideAt)
      out.set(e.targetId, {
        ...seen,
        setAsideAt: e.at,
        ...(e.pipeline ? { pipeline: e.pipeline } : {}),
      });
    if (
      e.action === "extraction_hint_applied" &&
      !seen.appliedAt &&
      !seen.withdrawnAt &&
      !seen.setAsideAt
    )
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

/**
 * A trial past its 60 days is set aside whether or not the loop has written that down yet, so a
 * prompt never carries a trial the loop stopped looking at.
 */
export function hintPhase(i: HintInstance, now: number): HintPhase {
  if (i.withdrawnAt) return "withdrawn";
  if (i.appliedAt) return "applied";
  if (i.setAsideAt) return "set_aside";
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
  /** The model's read failed: the post shows whatever fault is asked about. */
  failed?: boolean;
}

export const showsSignature = (post: HintPost, signature: HintSignature) =>
  signature.kind === "evidence_dropped" ? post.dropped : post.unitFailures.has(signature.family);

/** A fault of the closed set other than `signature`: what a hint must not make worse. */
const showsOtherFault = (post: HintPost, signature: HintSignature) =>
  signature.kind === "evidence_dropped"
    ? post.unitFailures.size > 0
    : post.dropped || [...post.unitFailures].some((f) => f !== signature.family);

export interface ArmTally {
  posts: number;
  /** Posts that show the fault the hint is for, and posts the model failed to read. */
  failing: number;
  /** Verified figures, and the posts that have at least one. */
  verified: number;
  withVerified: number;
  /** Posts that show another fault of the closed set. */
  other: number;
  /** Posts the model failed to read; they are in `failing` too. */
  failed: number;
}

const emptyTally = (): ArmTally => ({
  posts: 0,
  failing: 0,
  verified: 0,
  withVerified: 0,
  other: 0,
  failed: 0,
});

function count(t: ArmTally, p: HintPost, signature: HintSignature) {
  t.posts++;
  t.verified += p.verified;
  if (p.verified > 0) t.withVerified++;
  if (p.failed) t.failed++;
  if (p.failed || showsSignature(p, signature)) t.failing++;
  if (showsOtherFault(p, signature)) t.other++;
}

/** Both arms of an instance, over the posts read from `since` on. */
export function armTallies(
  posts: readonly HintPost[],
  instance: HintInstance,
  since: number,
): Record<HintArm, ArmTally> {
  const out: Record<HintArm, ArmTally> = { hint: emptyTally(), control: emptyTally() };
  const signature = hintTemplate(instance.template)?.signature;
  if (!signature) return out;
  for (const p of posts) {
    const arm = p.stamp.arms[instance.id];
    if (!arm || Date.parse(p.analyzedAt) < since) continue;
    count(out[arm], p, signature);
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
 * One look at a trial: may the hint be applied on these posts? Both arms need their posts, the
 * hint arm must fail less beyond chance (at one look's share of the 1 %), it must not have got
 * there by silencing figures, and it must not show another fault of the closed set more than the
 * control does. Null: not on this look.
 */
export function trialVerdict(t: Record<HintArm, ArmTally>): HintVerdict | null {
  if (t.hint.posts < MIN_ARM_POSTS || t.control.posts < MIN_ARM_POSTS) return null;
  const p = fisherLower(t.hint.failing, t.hint.posts, t.control.failing, t.control.posts);
  if (p > CHECKPOINT_ALPHA || !keepsFigures(t)) return null;
  if (fisherLower(t.control.other, t.control.posts, t.hint.other, t.hint.posts) <= GUARD_ALPHA)
    return null;
  return {
    p,
    reason: `${rate(t.hint)} posts with the hint show the fault against ${rate(t.control)} without it (p = ${p.toFixed(4)}), and the hint keeps ${perPost(t.hint).toFixed(2)} verified figures a post against ${perPost(t.control).toFixed(2)}`,
  };
}

export interface TrialStanding {
  /** The first checkpoint's verdict that lets the hint be applied, or null. */
  verdict: HintVerdict | null;
  /** The arms at that checkpoint, or as they are now when there is no verdict. */
  tallies: Record<HintArm, ArmTally>;
  /** Checkpoints looked at so far. */
  looked: number;
  /** Every checkpoint has been looked at without a verdict: the trial is over. */
  exhausted: boolean;
}

/**
 * Where a trial stands: its posts in the order they were read, looked at once each time the
 * smaller arm reaches a checkpoint. The answer for a checkpoint rests on the posts read up to
 * it, so a later run finds the same answer and a daily look is not a daily test.
 */
export function trialStanding(posts: readonly HintPost[], instance: HintInstance): TrialStanding {
  const tallies: Record<HintArm, ArmTally> = { hint: emptyTally(), control: emptyTally() };
  const signature = hintTemplate(instance.template)?.signature;
  if (!signature) return { verdict: null, tallies, looked: 0, exhausted: false };
  const since = Date.parse(instance.startedAt);
  const mine = posts
    .map((p) => ({ p, arm: p.stamp.arms[instance.id], at: Date.parse(p.analyzedAt) }))
    .filter((x): x is { p: HintPost; arm: HintArm; at: number } => !!x.arm && x.at >= since)
    .sort((a, b) => a.at - b.at);
  let looked = 0;
  for (const { p, arm } of mine) {
    count(tallies[arm], p, signature);
    const reached = Math.min(tallies.hint.posts, tallies.control.posts);
    if (looked >= TRIAL_CHECKPOINTS.length || reached < TRIAL_CHECKPOINTS[looked]!) continue;
    looked++;
    const verdict = trialVerdict(tallies);
    if (verdict)
      return {
        verdict,
        tallies: { hint: { ...tallies.hint }, control: { ...tallies.control } },
        looked,
        exhausted: false,
      };
  }
  return { verdict: null, tallies, looked, exhausted: looked >= TRIAL_CHECKPOINTS.length };
}

const share = (t: ArmTally) => `${t.withVerified} of ${t.posts}`;

/**
 * Must an applied hint be taken back? When the posts held out show the fault less beyond chance,
 * or more of them keep a verified figure beyond chance. Both are tests, not a comparison of two
 * averages: a hundred posts' mean moves by a tenth on its own. Null: it stands.
 */
export function appliedVerdict(t: Record<HintArm, ArmTally>): HintVerdict | null {
  if (t.control.posts < MIN_HOLDOUT_POSTS || t.hint.posts < MIN_ARM_POSTS) return null;
  const p = fisherLower(t.control.failing, t.control.posts, t.hint.failing, t.hint.posts);
  if (p <= HINT_ALPHA)
    return {
      p,
      reason: `the posts held out do better: ${rate(t.control)} show the fault against ${rate(t.hint)} with the hint (p = ${p.toFixed(4)})`,
    };
  const figures = fisherLower(
    t.hint.withVerified,
    t.hint.posts,
    t.control.withVerified,
    t.control.posts,
  );
  if (figures <= HINT_ALPHA)
    return {
      p: figures,
      reason: `the hint costs verified figures: ${share(t.hint)} posts with it have one against ${share(t.control)} of the posts held out (p = ${figures.toFixed(4)})`,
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

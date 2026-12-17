import type { ProbeRow } from "@/shared/contracts/probe-repo";

/**
 * What the known-answer probes say about a change: the same posts read before and after it, and
 * how many went from right to not right against how many went the other way. This is the reading
 * a loop may act on (probe-standing.server.ts); the summary on the Autonomy page (probe-strata.ts)
 * stays a description.
 *
 * The unit is the post, not the check and not the fixture. One bad reading of a post fails
 * several of its checks at once, and a post's variants (`<id>~unit`, `~removal`, `~distractor`)
 * are nearly the same text read by the same model, so they fail together too: counting either as
 * independent would make one post look like evidence. A post is right on a side when every one
 * of its fixtures compared on that side is right. A fixture is compared only when both sides
 * graded exactly the same checks (`checkDigest` covers the fixture's text and the expected
 * answer), so an edited fixture is never compared with its old self. A probe the chain threw on
 * is a reading that is not right (it graded nothing, so it is compared whatever the fixture's
 * checks were before); with nothing right to compare it with, it is left out.
 *
 * The verdict is a one-sided sign test on the posts that changed: under "no difference" a post is
 * as likely to turn bad as to turn good, whatever the noise of the model. It asks for 1 %, because
 * a loop looks at it every day.
 */

/** Results are kept this long; the summary on the page reads 30 days. */
export const PROBE_RETENTION_DAYS = 90;
/** Posts read on both sides before the test says anything. */
export const MIN_PAIRED_POSTS = 20;
/** The chance the test accepts of calling an unchanged chain worse. */
export const SHIFT_ALPHA = 0.01;

export type ShiftVerdict = "regressed" | "no_regression" | "too_few";

export interface ProbeShift {
  /** Posts read on both sides, on the same checks. */
  paired: number;
  /** Right before, not right after. */
  worse: number;
  /** Not right before, right after. */
  better: number;
  /** One-sided sign test: the chance of this many or more turning worse, were nothing different. */
  p: number;
  verdict: ShiftVerdict;
}

interface Reading {
  /** The chain threw on the post: nothing was graded. */
  errored: boolean;
  digests: string;
  ok: boolean;
}

/** The post a fixture is a reading of: a variant belongs to the post it was made from. */
export const postOf = (fixtureId: string) => fixtureId.split("~")[0]!;

/** The latest reading of each fixture: the checks of its newest run, as one answer. */
function readings(rows: readonly ProbeRow[]): Map<string, Reading> {
  const usable = rows.filter((r) => r.kind === "error" || !!r.checkDigest);
  const newest = new Map<string, { at: number; runId: string }>();
  for (const r of usable) {
    const at = Date.parse(r.probedAt);
    const seen = newest.get(r.fixtureId);
    if (!seen || at > seen.at) newest.set(r.fixtureId, { at, runId: r.runId });
  }
  const checks = new Map<string, ProbeRow[]>();
  for (const r of usable) {
    if (newest.get(r.fixtureId)?.runId !== r.runId) continue;
    checks.set(r.fixtureId, [...(checks.get(r.fixtureId) ?? []), r]);
  }
  const out = new Map<string, Reading>();
  for (const [fixtureId, list] of checks) {
    const errored = list.some((r) => r.kind === "error");
    out.set(fixtureId, {
      errored,
      digests: list
        .map((r) => r.checkDigest ?? "")
        .sort()
        .join("|"),
      ok: !errored && list.every((r) => r.result === "ok"),
    });
  }
  return out;
}

/** P(X >= k) for X ~ Binomial(n, 1/2). */
export function signTestP(k: number, n: number): number {
  if (n <= 0 || k <= 0) return 1;
  let term = Math.pow(0.5, n);
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    if (i >= k) sum += term;
    term = (term * (n - i)) / (i + 1);
  }
  return Math.min(1, sum);
}

/** The shift between two sets of graded rows; the caller decides what "before" and "after" are. */
export function pairedShift(before: readonly ProbeRow[], after: readonly ProbeRow[]): ProbeShift {
  const a = readings(before);
  const b = readings(after);
  const posts = new Map<string, { then: boolean; now: boolean }>();
  for (const [fixtureId, now] of b) {
    const then = a.get(fixtureId);
    if (!then || then.errored) continue;
    if (!now.errored && then.digests !== now.digests) continue;
    const post = postOf(fixtureId);
    const seen = posts.get(post) ?? { then: true, now: true };
    posts.set(post, { then: seen.then && then.ok, now: seen.now && now.ok });
  }
  let worse = 0;
  let better = 0;
  for (const p of posts.values()) {
    if (p.then && !p.now) worse++;
    if (!p.then && p.now) better++;
  }
  const paired = posts.size;
  const p = signTestP(worse, worse + better);
  const verdict: ShiftVerdict =
    paired < MIN_PAIRED_POSTS
      ? "too_few"
      : worse > better && p <= SHIFT_ALPHA
        ? "regressed"
        : "no_regression";
  return { paired, worse, better, p, verdict };
}

/**
 * The fixtures read on the "before" side and not yet on the "after" side: what a probe run reads
 * first while a comparison is waited for. The probes otherwise take the posts probed longest ago,
 * and those are the ones least likely to have a reading on the side to compare with. A fixture
 * the chain threw on once is read once more, so a passing fault is not a verdict for the week
 * the corpus takes to come round; one that threw twice has its answer.
 */
export function unpaired(before: readonly ProbeRow[], after: readonly ProbeRow[]): Set<string> {
  const b = readings(after);
  const thrown = new Map<string, Set<string>>();
  for (const r of after)
    if (r.kind === "error")
      thrown.set(r.fixtureId, (thrown.get(r.fixtureId) ?? new Set()).add(r.runId));
  const out = new Set<string>();
  for (const [fixtureId, then] of readings(before)) {
    if (then.errored) continue;
    const now = b.get(fixtureId);
    if (!now || (now.errored && (thrown.get(fixtureId)?.size ?? 0) < 2)) out.add(fixtureId);
  }
  return out;
}

/** "9 of 31 posts turned wrong, 0 turned right (p = 0.002)". */
export const describeShift = (s: ProbeShift) =>
  `${s.worse} of ${s.paired} post(s) read both times turned wrong and ${s.better} turned right (p = ${s.p.toFixed(3)})`;

/** True when the row's route (the models that answered, joined with " + ") names the model. */
export const routeNames = (route: string, model: string) => route.split(" + ").includes(model);

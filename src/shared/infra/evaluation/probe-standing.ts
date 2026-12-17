import type { ProbeRow } from "@/shared/contracts/probe-repo";

/**
 * What the known-answer probes say about a change: the same posts read before and after it, and
 * how many went from right to not right against how many went the other way. This is the reading
 * a loop may act on (probe-standing.server.ts); the summary on the Autonomy page (probe-strata.ts)
 * stays a description.
 *
 * The unit is the post, not the check: one bad reading of a post fails several of its checks at
 * once, and counting them as independent would make a single post look like evidence. A post is
 * paired only when both sides graded exactly the same checks (`checkDigest` covers the fixture's
 * text and the expected answer), so an edited fixture is never compared with its old self.
 *
 * The verdict is a one-sided sign test on the posts that changed: under "no difference" a post is
 * as likely to turn bad as to turn good, whatever the noise of the model. It asks for 1 %, because
 * a loop looks at it every day.
 */

/** Posts read on both sides before the test says anything. */
export const MIN_PAIRED_POSTS = 20;
/** The chance the test accepts of calling an unchanged chain worse. */
export const SHIFT_ALPHA = 0.01;

export type ShiftVerdict = "regressed" | "no_regression" | "too_few";

export interface ProbeShift {
  /** Posts graded on the same checks on both sides. */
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
  at: number;
  runId: string;
  digests: string;
  ok: boolean;
}

/** The latest graded reading of each post: the checks of its newest run, as one answer. */
function readings(rows: readonly ProbeRow[]): Map<string, Reading> {
  const newest = new Map<string, { at: number; runId: string }>();
  for (const r of rows) {
    if (!r.checkDigest || r.kind === "error") continue;
    const at = Date.parse(r.probedAt);
    const seen = newest.get(r.fixtureId);
    if (!seen || at > seen.at) newest.set(r.fixtureId, { at, runId: r.runId });
  }
  const checks = new Map<string, ProbeRow[]>();
  for (const r of rows) {
    if (!r.checkDigest || r.kind === "error") continue;
    if (newest.get(r.fixtureId)?.runId !== r.runId) continue;
    checks.set(r.fixtureId, [...(checks.get(r.fixtureId) ?? []), r]);
  }
  const out = new Map<string, Reading>();
  for (const [fixtureId, list] of checks)
    out.set(fixtureId, {
      at: newest.get(fixtureId)!.at,
      runId: newest.get(fixtureId)!.runId,
      digests: list
        .map((r) => r.checkDigest!)
        .sort()
        .join("|"),
      ok: list.every((r) => r.result === "ok"),
    });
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
  let paired = 0;
  let worse = 0;
  let better = 0;
  for (const [fixtureId, now] of b) {
    const then = a.get(fixtureId);
    if (!then || then.digests !== now.digests) continue;
    paired++;
    if (then.ok && !now.ok) worse++;
    if (!then.ok && now.ok) better++;
  }
  const p = signTestP(worse, worse + better);
  const verdict: ShiftVerdict =
    paired < MIN_PAIRED_POSTS
      ? "too_few"
      : worse > better && p <= SHIFT_ALPHA
        ? "regressed"
        : "no_regression";
  return { paired, worse, better, p, verdict };
}

/** "9 of 31 posts turned wrong, 0 turned right (p = 0.002)". */
export const describeShift = (s: ProbeShift) =>
  `${s.worse} of ${s.paired} post(s) read both times turned wrong and ${s.better} turned right (p = ${s.p.toFixed(3)})`;

/** True when the row's route (the models that answered, joined with " + ") names the model. */
export const routeNames = (route: string, model: string) => route.split(" + ").includes(model);

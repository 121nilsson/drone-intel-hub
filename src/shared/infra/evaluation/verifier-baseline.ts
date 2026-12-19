import type { VerifierRule } from "@/entities/drone/verification-rules";
import { PASS_PATH_RULES, RULE_OF_PATH, type PassPathRule } from "@/entities/drone/verifier-paths";
import type { KnownAnswerResult } from "./verifier-known-answers";

/**
 * The baseline of the known-answer gate and the two decisions made on it (step 1 of
 * docs/plans/verifier-paths.md). Pure: the test reads the file and calls `compareToBaseline`; the
 * script that is the file's only writer calls `decideBaseline` and writes only when it says ok.
 *
 * What the gate protects is principle 7: the verifier is the ruler other loops are scored by, so
 * it may become stricter on its own account but never more lenient without a person seeing it. A
 * known leak is a wrong case that verifies today and is written down as such; it may be added only
 * for a case that is new, and it leaves the list when the code catches it.
 */

export interface BaselineEntry extends Omit<KnownAnswerResult, "content" | "rule" | "decidedBy"> {
  /** Absent only in a baseline written before the hash existed; the script adds it once. */
  content?: string;
  /** Absent only in a baseline written before the rule ids (`deterministic-28`); filled in once. */
  rule?: VerifierRule;
  decidedBy?: VerifierRule | null;
  /** A wrong case that verifies: a gap the verifier has today. Never set by hand. */
  knownLeak?: true;
}

export interface Finding {
  id: string;
  kind: "lenient" | "stricter" | "invariant" | "closed" | "content" | "drift" | "missing" | "extra";
  message: string;
}

const FIELDS = ["kind", "aimedAt", "mutation", "state", "identity", "path"] as const;

const show = (r: Pick<KnownAnswerResult, "state" | "identity" | "path">) =>
  `${r.state}, identity ${r.identity}${r.path ? ` by ${r.path}` : ""}`;

/** `<fixture>:<attribute>:<figure>:right`, the case a variant grew from. */
export const baseOf = (id: string) => `${id.slice(0, id.lastIndexOf(":"))}:right`;

/** The entry as it is written: fixed key order, so a diff shows only what changed. */
export function toEntry(r: KnownAnswerResult): BaselineEntry {
  return {
    id: r.id,
    kind: r.kind,
    ...(r.aimedAt ? { aimedAt: r.aimedAt } : {}),
    ...(r.mutation ? { mutation: r.mutation } : {}),
    state: r.state,
    identity: r.identity,
    path: r.path,
    rule: r.rule,
    decidedBy: r.decidedBy,
    content: r.content,
    ...(r.kind === "wrong" && r.state === "verified" ? { knownLeak: true as const } : {}),
  };
}

/**
 * What the current code does against the baseline, one finding per case that differs. A wrong case
 * that leaks without being a known leak is the one the build exists to stop.
 */
export function compareToBaseline(
  baseline: readonly BaselineEntry[],
  current: readonly KnownAnswerResult[],
): Finding[] {
  const found: Finding[] = [];
  const before = new Map(baseline.map((e) => [e.id, e]));
  const now = new Map(current.map((r) => [r.id, r]));
  for (const r of current) {
    if (r.kind === "invariant" && r.state === "verified")
      found.push({
        id: r.id,
        kind: "invariant",
        message: `${r.id}: an invariant case verifies (${show(r)}). Nothing may pass a quote filed under a system the post does not name, or a figure the post does not contain: fix the verifier`,
      });
    const old = before.get(r.id);
    if (!old) {
      found.push(
        r.kind === "wrong" && r.state === "verified"
          ? {
              id: r.id,
              kind: "lenient",
              message: `${r.id}: a wrong case leaks (${show(r)}) and is not a known leak. More lenient: not allowed, fix the verifier`,
            }
          : { id: r.id, kind: "extra", message: `${r.id}: built now, not in the baseline` },
      );
      continue;
    }
    const sameContent = old.content === r.content;
    if (FIELDS.every((f) => (old[f] ?? null) === (r[f] ?? null))) {
      // The same verdict reached by another branch, or a baseline from before the rules existed.
      if (sameContent && !(old.rule === r.rule && (old.decidedBy ?? null) === r.decidedBy))
        found.push({
          id: r.id,
          kind: "drift",
          message: old.rule
            ? `${r.id}: decided by ${old.decidedBy ?? "nothing"} (identity ${old.rule}) at the baseline, by ${r.decidedBy ?? "nothing"} (identity ${r.rule}) now. Run npm run verifier:baseline`
            : `${r.id}: the baseline has no rule for it. Run npm run verifier:baseline`,
        });
      if (!sameContent)
        found.push({
          id: r.id,
          kind: old.content === undefined ? "drift" : "content",
          message:
            old.content === undefined
              ? `${r.id}: the baseline has no content hash for it. Run npm run verifier:baseline`
              : `${r.id}: case content changed (its post, figure, quote, anchor or system is not the one the baseline was written for). Run npm run verifier:baseline and show the case in the PR`,
        });
      continue;
    }
    if (r.kind === "wrong" && r.state === "verified" && !old.knownLeak)
      found.push({
        id: r.id,
        kind: "lenient",
        message: `${r.id}: a wrong case that was caught (${show(old)}) leaks now (${show(r)}). More lenient: not allowed, fix the verifier`,
      });
    else if (r.kind === "wrong" && old.knownLeak && r.state !== "verified")
      found.push({
        id: r.id,
        kind: "closed",
        message: `${r.id}: a known leak is caught now (${show(r)}). Run npm run verifier:baseline`,
      });
    else if (r.kind !== "wrong" && old.state === "verified" && r.state !== "verified")
      found.push({
        id: r.id,
        kind: "stricter",
        message: `${r.id}: a right case verified at the baseline is ${r.state} now (${show(r)}). Stricter: run npm run verifier:baseline and show the cost in the PR`,
      });
    else
      found.push({
        id: r.id,
        kind: "drift",
        message: `${r.id}: was ${show(old)}, is ${show(r)}. Run npm run verifier:baseline`,
      });
  }
  for (const e of baseline)
    if (!now.has(e.id))
      found.push({ id: e.id, kind: "missing", message: `${e.id}: in the baseline, not built now` });
  return found;
}

export type BaselineDecision =
  { ok: true; next: BaselineEntry[]; changes: string[] } | { ok: false; refusals: Finding[] };

/** The fixture a case id names. */
const fixtureOf = (id: string) => id.slice(0, id.indexOf(":"));

/**
 * Whether the baseline may be rewritten to the current results, and to what. Refused, writing
 * nothing, when:
 *  - an invariant case verifies;
 *  - a wrong case the baseline has as caught verifies now;
 *  - a case changes kind (a mutation turned from wrong to right would hide its leaks as right
 *    cases);
 *  - a caught wrong case is no longer built although its fixture is in the corpus and its right
 *    case is still verified (a renamed or dropped mutation, or a path move: the old cases vanish
 *    and new ones appear as new). When the verifier now holds the right case, there is nothing
 *    left for that path to let through and the case goes freely. A caught invariant case is built
 *    from every right case whatever its state, so it never goes while its fixture is there.
 *    Removing or renaming a mutation on purpose is an edit of the baseline file by hand, which is
 *    what the review of the change should see;
 *  - a new wrong case leaks and its right case is not new, unless that right case has the same
 *    state and identity path as at the baseline: a leak that exists only because the verifier now
 *    accepts the right case, or by another path, is that change's own cost.
 * Allowed freely: right cases changing state (a stricter rule's cost, shown as the diff), leaks
 * leaving the list, a leak for a case that is new because a fixture or a mutation is, and a
 * baseline entry without a content hash gaining one. `fixtures` are the fixture prefixes of the
 * corpus (`fixturePrefix`).
 */
export function decideBaseline(
  existing: readonly BaselineEntry[] | undefined,
  current: readonly KnownAnswerResult[],
  fixtures: ReadonlySet<string>,
): BaselineDecision {
  const before = new Map((existing ?? []).map((e) => [e.id, e]));
  const now = new Map(current.map((r) => [r.id, r]));
  const refusals: Finding[] = [];
  for (const r of current) {
    if (r.kind === "invariant" && r.state === "verified")
      refusals.push({
        id: r.id,
        kind: "invariant",
        message: `${r.id}: an invariant case verifies (${show(r)})`,
      });
    const old = before.get(r.id);
    if (old && old.kind !== r.kind)
      refusals.push({
        id: r.id,
        kind: "drift",
        message: `${r.id}: the case changes kind (${old.kind} to ${r.kind})`,
      });
    if (r.kind !== "wrong" || r.state !== "verified" || !existing) continue;
    if (old) {
      if (!old.knownLeak)
        refusals.push({
          id: r.id,
          kind: "lenient",
          message: `${r.id}: a wrong case the baseline has as caught (${show(old)}) verifies now (${show(r)})`,
        });
      continue;
    }
    const base = before.get(baseOf(r.id));
    const baseNow = now.get(baseOf(r.id));
    if (base && (!baseNow || baseNow.state !== base.state || baseNow.path !== base.path))
      refusals.push({
        id: r.id,
        kind: "lenient",
        message: `${r.id}: a new wrong case leaks, and its right case (${baseOf(r.id)}) is ${show(base)} at the baseline and ${baseNow ? show(baseNow) : "not built"} now: the verifier changed what it accepts`,
      });
  }
  for (const e of existing ?? []) {
    if (e.kind === "right" || e.knownLeak || now.has(e.id) || !fixtures.has(fixtureOf(e.id)))
      continue;
    // A wrong case is built from a right case a path passes; one the verifier holds has none.
    const base = e.kind === "wrong" ? now.get(baseOf(e.id)) : undefined;
    if (base && base.state !== "verified") continue;
    refusals.push({
      id: e.id,
      kind: "missing",
      message: `${e.id}: a caught ${e.kind} case is not built any more, though its fixture is in the corpus${e.kind === "wrong" ? " and its right case is still verified" : ""}. If a mutation was removed or renamed on purpose, edit the baseline file by hand so that the review sees it`,
    });
  }
  if (refusals.length) return { ok: false, refusals };
  const next = current.map(toEntry).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const changes: string[] = [];
  const count = (label: string, n: number) => n && changes.push(`${n} ${label}`);
  const ids = new Set(current.map((r) => r.id));
  count("case(s) added", next.filter((e) => !before.has(e.id)).length);
  count("case(s) gone", [...before.keys()].filter((id) => !ids.has(id)).length);
  count(
    "case(s) hashed or with changed content",
    next.filter((e) => before.has(e.id) && before.get(e.id)!.content !== e.content).length,
  );
  // A rule that moved with the verdict is the verdict's own change and is counted above; this is a
  // rule that appeared, or another branch reaching the same state by the same path.
  count(
    "case(s) given a rule or with another one",
    next.filter((e) => {
      const old = before.get(e.id);
      if (!old) return false;
      if (old.rule === undefined) return true;
      return (
        old.state === e.state &&
        old.path === e.path &&
        (old.rule !== e.rule || (old.decidedBy ?? null) !== e.decidedBy)
      );
    }).length,
  );
  count(
    "known leak(s) added",
    next.filter((e) => e.knownLeak && !before.get(e.id)?.knownLeak).length,
  );
  count(
    "known leak(s) closed",
    next.filter((e) => !e.knownLeak && before.get(e.id)?.knownLeak).length,
  );
  count(
    "right case(s) no longer verified",
    next.filter(
      (e) => e.kind !== "wrong" && e.state !== "verified" && before.get(e.id)?.state === "verified",
    ).length,
  );
  count(
    "right case(s) verified now",
    next.filter(
      (e) =>
        e.kind !== "wrong" &&
        e.state === "verified" &&
        before.get(e.id) &&
        before.get(e.id)!.state !== "verified",
    ).length,
  );
  return { ok: true, next, changes };
}

/**
 * The mutation kinds with a known leak, per pass rule: what the path brake does not count towards
 * a hold (verifier-path-measure.ts). CI already knows these gaps; counting them would hold the
 * paths in the first runs. `npm run verifier:baseline` writes it next to the known answers
 * (verifier-known-leaks.json) because runtime code must not import from `src/test`, and a test
 * fails when the file and the baseline disagree. A kind counts as a known leak when any of its
 * cases is one.
 */
export type KnownLeakKinds = Record<PassPathRule, string[]>;

export function knownLeakKinds(entries: readonly BaselineEntry[]): KnownLeakKinds {
  const out = Object.fromEntries(PASS_PATH_RULES.map((r) => [r, new Set<string>()])) as Record<
    PassPathRule,
    Set<string>
  >;
  for (const e of entries)
    if (e.kind === "wrong" && e.knownLeak && e.aimedAt && e.mutation)
      out[RULE_OF_PATH[e.aimedAt]].add(e.mutation);
  return Object.fromEntries(PASS_PATH_RULES.map((r) => [r, [...out[r]].sort()])) as KnownLeakKinds;
}

/**
 * The cases of a stored baseline, or undefined for a missing, unparseable or empty one. The script
 * treats that as an error unless told it is the first baseline: a deleted file must not turn every
 * leak into a known one.
 */
export function parseBaseline(text: string | undefined): BaselineEntry[] | undefined {
  if (!text) return undefined;
  try {
    const cases = (JSON.parse(text) as { cases?: unknown } | null)?.cases;
    return Array.isArray(cases) && cases.length ? (cases as BaselineEntry[]) : undefined;
  } catch {
    return undefined;
  }
}

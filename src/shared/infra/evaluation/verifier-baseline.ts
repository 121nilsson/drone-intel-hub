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

export interface BaselineEntry extends KnownAnswerResult {
  /** A wrong case that verifies: a gap the verifier has today. Never set by hand. */
  knownLeak?: true;
}

export interface Finding {
  id: string;
  kind: "lenient" | "stricter" | "invariant" | "closed" | "drift" | "missing" | "extra";
  message: string;
}

const FIELDS = ["kind", "aimedAt", "mutation", "state", "identity", "path"] as const;

const show = (r: KnownAnswerResult) =>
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
    if (FIELDS.every((f) => (old[f] ?? null) === (r[f] ?? null))) continue;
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

/**
 * Whether the baseline may be rewritten to the current results, and to what. Refused, writing
 * nothing, when an invariant case verifies; when a wrong case the baseline has as caught verifies
 * now; or when a new wrong case leaks only because its right case, not verified at the baseline,
 * reaches a path now (the new leak is that change's own cost and a person has to see it). Allowed
 * freely: right cases changing state (a stricter rule's cost, shown as the diff), leaks leaving the
 * list, and a leak for a case that is new because a fixture or a mutation is.
 */
export function decideBaseline(
  existing: readonly BaselineEntry[] | undefined,
  current: readonly KnownAnswerResult[],
): BaselineDecision {
  const before = new Map((existing ?? []).map((e) => [e.id, e]));
  const mutations = new Set((existing ?? []).map((e) => e.mutation).filter(Boolean));
  const refusals: Finding[] = [];
  for (const r of current) {
    if (r.kind === "invariant" && r.state === "verified")
      refusals.push({
        id: r.id,
        kind: "invariant",
        message: `${r.id}: an invariant case verifies (${show(r)})`,
      });
    if (r.kind !== "wrong" || r.state !== "verified" || !existing) continue;
    const old = before.get(r.id);
    if (old && !old.knownLeak)
      refusals.push({
        id: r.id,
        kind: "lenient",
        message: `${r.id}: a wrong case the baseline has as caught (${show(old)}) verifies now (${show(r)})`,
      });
    const base = before.get(baseOf(r.id));
    if (!old && base && base.state !== "verified" && mutations.has(r.mutation))
      refusals.push({
        id: r.id,
        kind: "lenient",
        message: `${r.id}: leaks only because its right case (${baseOf(r.id)}, ${show(base)}) is verified now: the verifier got more lenient`,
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

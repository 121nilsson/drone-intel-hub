import { toleranceFor } from "@/entities/normalization/core-registry";
import { claimGrade, isSearchOnly, kindHolds, readerHolds, readerObjects } from "./claim-review";
import { rawPoint } from "./consensus";
import { attributeSemantic } from "./spec-engine";
import { clusterObservations } from "./verification-sources";
import type { SpecAttribute, SpecClaim } from "./types";

/**
 * The grounds the contradiction check needs before its pick sets a report aside (plan §7.3): the
 * model may say which report it thinks is right, but that is the system judging itself. A pick is
 * recorded only where the machine's own evidence separates the reports, and that evidence never
 * comes from a person or from the check's own past verdicts:
 *
 *  - checks: the set-aside report fails one of the deterministic checks (its quote is not in the
 *    post, its unit or bounds fail);
 *  - reader: the second reader (or the challenger) contradicted it with an earned objection;
 *  - confirmed: the picked report is confirmed (a passed verification, an earned reader vote, an
 *    applied unit correction) and the set-aside one is not;
 *
 * The second reader's bare verdicts are not a ground: it counts only where its controls earned it
 * a vote or an objection, the same rule consensus follows (reader-vote.ts).
 *  - sources: at least two independent observations give the picked figure and only the set-aside
 *    report's own gives its figure. An observation is what verification-sources.ts groups as one
 *    voice: one outlet, or posts that are reposts or near-duplicates of each other. A page only our
 *    own search knows is none.
 *
 * Where none holds, both reports are faithful to their own sources and the honest outcome is an
 * unresolved dispute, shown as such: entailment cannot say which spec sheet is right. Outlet
 * accuracy is not a ground, because it is partly made of this check's own outlier verdicts. Pure.
 */

export type ContradictionGround = "checks" | "reader" | "confirmed" | "sources";

export const GROUND_TEXT: Record<ContradictionGround, string> = {
  checks: "it fails a deterministic check",
  reader: "the second reader contradicted it with an earned objection",
  confirmed: "the picked report is confirmed and this one is not",
  sources:
    "two or more independent sources give the picked figure and only this report's own source gives its figure",
};

const FAILING = new Set([
  "evidence_span",
  "unit_dimension",
  "bounds",
  "identity",
  "value_in_quote",
]);

/** Two claims state the same figure, within the attribute's tolerance. */
export function sameFigure(spec: SpecAttribute, a: SpecClaim, b: SpecClaim): boolean {
  const pa = rawPoint(spec, a);
  const pb = rawPoint(spec, b);
  if (!pa || !pb) return String(a.value).trim() === String(b.value).trim();
  if ((pa.unit ?? "") !== (pb.unit ?? "")) return false;
  const tol = toleranceFor(attributeSemantic(spec));
  // Measured from the smaller figure, so the answer does not depend on which claim is asked first.
  const base = Math.min(Math.abs(pa.value), Math.abs(pb.value));
  return Math.abs(pa.value - pb.value) < Math.max(tol.rel * base, tol.abs, 1e-9);
}

/** The observations (independent voices) among `among` that state the same figure as `c`. */
function observationsFor(
  spec: SpecAttribute,
  c: SpecClaim,
  groups: readonly (readonly SpecClaim[])[],
): Set<number> {
  const out = new Set<number>();
  groups.forEach((g, i) => {
    if (g.some((o) => sameFigure(spec, c, o))) out.add(i);
  });
  return out;
}

/** Why `other` may be set aside in favour of `picked`, or undefined: the dispute stays open. */
export function groundAgainst(
  spec: SpecAttribute,
  picked: SpecClaim,
  other: SpecClaim,
  among: readonly SpecClaim[],
): ContradictionGround | undefined {
  // An analyst's confirmation outranks every machine ground: such a report is never set aside.
  if (other.review?.verdict === "confirmed") return undefined;
  if (
    other.verification?.state === "rejected" ||
    other.verification?.checks.some(
      (k) => k.applicable && k.verdict === "fail" && FAILING.has(k.kind),
    )
  )
    return "checks";
  if (readerObjects(other)) return "reader";
  // A report a reader holds had passed: setting it aside would take it out of the count,
  // which a hold never does, and the verdict would outlive the hold.
  if (
    claimGrade(picked) === "confirmed" &&
    claimGrade(other) !== "confirmed" &&
    !readerHolds(other) &&
    !kindHolds(other)
  )
    return "confirmed";
  // A page only our own search knows is no observation: two of them would outvote a followed outlet.
  if (isSearchOnly(picked) && !isSearchOnly(other)) return undefined;
  const groups = clusterObservations(among.filter((c) => !isSearchOnly(c)));
  const forPicked = observationsFor(spec, picked, groups);
  const forOther = observationsFor(spec, other, groups);
  const ownGroup = groups.findIndex((g) => g.includes(other));
  // A searched page has no observation of its own, and must not keep the others' dispute open.
  if (forPicked.size >= 2 && forOther.size <= 1 && !forPicked.has(ownGroup)) return "sources";
  return undefined;
}

/** The picked report itself must stand: not rejected, not objected to, not held by the reader. */
export function pickStands(picked: SpecClaim): boolean {
  return (
    picked.verification?.state !== "rejected" &&
    !readerObjects(picked) &&
    !readerHolds(picked) &&
    !kindHolds(picked)
  );
}

export interface GroundAudit {
  /** Outliers set aside on this ground. */
  outliers: number;
  /** Of those, reports an analyst later rejected: the check and the analyst agree. */
  agreed: number;
  /** Of those, reports an analyst later confirmed: the ground was wrong. */
  disagreed: number;
}

/**
 * How each ground has fared against analysts' verdicts, shown as a spot check only: nothing
 * reads this to move a bar, so a person's sample never decides what the check may do.
 */
export function groundAudit(
  drones: readonly { specs: readonly SpecAttribute[] }[],
): Map<ContradictionGround | "none", GroundAudit> {
  const out = new Map<ContradictionGround | "none", GroundAudit>();
  for (const d of drones)
    for (const s of d.specs)
      for (const c of s.claims) {
        if (c.adjudication?.verdict !== "outlier") continue;
        const key = c.adjudication.ground ?? "none";
        const a = out.get(key) ?? { outliers: 0, agreed: 0, disagreed: 0 };
        a.outliers++;
        if (c.review?.verdict === "rejected") a.agreed++;
        else if (c.review?.verdict === "confirmed") a.disagreed++;
        out.set(key, a);
      }
  return out;
}

/**
 * The machine evidence the grounds read, per claim in order: its grade, its verification state and
 * failing checks, and whether the reader objects. A dispute left open is asked again when this
 * changes. Outlets are not in it: a new report re-opens a dispute anyway (needsCheck).
 */
export function groundsKey(spec: SpecAttribute): string {
  const parts = spec.claims.map((c) =>
    [
      claimGrade(c),
      c.verification?.state ?? "",
      (c.verification?.checks ?? [])
        .filter((k) => k.applicable && k.verdict === "fail" && FAILING.has(k.kind))
        .map((k) => k.kind)
        .sort()
        .join("+"),
      readerObjects(c) ? "o" : "",
      c.review?.verdict ?? "",
    ].join(":"),
  );
  let h = 0x811c9dc5;
  const text = parts.join("|");
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${spec.claims.length}-${h.toString(16).padStart(8, "0")}`;
}

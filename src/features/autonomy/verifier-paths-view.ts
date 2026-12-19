import { STRATUM_MIN } from "@/entities/drone/verifier-controls";
import { pathKindLabel } from "@/entities/drone/verifier-paths";
import type {
  PathKindTally,
  PathMeasurement,
  VerifierPathRow,
  VerifierPathsStatus,
} from "@/shared/contracts/verifier-paths";
import { dateTime, pct, pctPrecise } from "@/shared/ui/format";

/**
 * What the "Verifier paths" panel says about each path, as plain data. Pure, so the wording of a
 * status is tested without rendering. A rate is the share of real posts on which a constructed
 * error passes; it is never called the path's error rate on real claims.
 */

export type PathStatusKey =
  "within" | "over" | "unproven" | "nothing_counts" | "too_few" | "not_measured";

export interface PathStatus {
  key: PathStatusKey;
  label: string;
  tone: "success" | "danger" | "muted" | "warning";
}

const STATUS: Record<PathStatusKey, PathStatus> = {
  within: { key: "within", label: "Within budget", tone: "success" },
  over: { key: "over", label: "Over budget", tone: "danger" },
  unproven: { key: "unproven", label: "Not proven either way", tone: "warning" },
  nothing_counts: { key: "nothing_counts", label: "Nothing counts", tone: "muted" },
  too_few: { key: "too_few", label: "Too few to tell", tone: "muted" },
  not_measured: {
    key: "not_measured",
    label: "Not measured under this version yet",
    tone: "muted",
  },
};

/** The tag of the latest look: a measurement counts only when it was made under this version. */
export function pathStatus(row: VerifierPathRow): PathStatus {
  const { look } = row;
  if (look.look === "measured" && look.measurement) return STATUS[look.measurement.verdict];
  return STATUS[look.look === "too_few" ? "too_few" : "not_measured"];
}

/** The share of posts, only where it says something (20 posts or more). */
const rateOf = (leaks: number, posts: number): string =>
  posts >= STRATUM_MIN ? ` (${pctPrecise(leaks / posts)})` : "";

/** The bound against the budget; none under 20 posts, where it would read as a verdict. */
export function boundAgainstBudget(
  m: Pick<PathMeasurement, "posts" | "bound">,
  budget: number,
  confidence: number,
): string {
  return m.posts >= STRATUM_MIN
    ? `Upper bound ${pctPrecise(m.bound)} (one-sided ${pct(confidence)}), against a ${pct(budget)} budget.`
    : `No percentage under ${STRATUM_MIN} posts.`;
}

/** The sentence a measurement is read as: what was built, on how many posts, and the verdict. */
export function measurementSentence(
  m: PathMeasurement,
  status: Pick<VerifierPathsStatus, "budget" | "confidence">,
): string {
  if (m.verdict === "nothing_counts")
    return `Built on ${m.posts} real posts; the table shows how often each kind passed.`;
  return `Constructed errors that count passed on ${m.leaks} of ${m.posts} real posts${rateOf(m.leaks, m.posts)}. ${boundAgainstBudget(m, status.budget, status.confidence)}`;
}

/**
 * What the tag means, for the line under it. It says what this measurement does; whether the path
 * is held is the standing's, and `steersSentence` says how a hold ends. A path held under an
 * earlier version stays held whatever a later measurement says until it is within budget, so none
 * of these says "nothing is held".
 */
export function statusExplanation(
  row: VerifierPathRow,
  status: Pick<VerifierPathsStatus, "budget" | "minPosts" | "version" | "switchOn">,
): string {
  const { minPosts, version, budget } = status;
  const s = pathStatus(row);
  const held = row.standing.kind === "held";
  switch (s.key) {
    case "within":
      return held
        ? "The bound is within the budget, so the hold made under an earlier verifier version ends at the next nightly run."
        : "The bound is within the budget: this measurement does not hold the path.";
    case "over": {
      const over = `Constructed errors pass on more real posts than a rate within the ${pct(budget)} budget allows.`;
      if (held) return `${over} The path is held.`;
      if (!status.switchOn) return `${over} The switch is off, so nothing is held now.`;
      if (row.ownerReleased)
        return `${over} The owner released it under ${version}, so it is not held again under this version.`;
      return `${over} It is held at the next nightly run: one path is held a night, so another path over budget may be ahead of it.`;
    }
    case "unproven":
      return "The bound is above the budget, but the count is not high enough to prove the rate is over it, so this measurement holds nothing.";
    case "nothing_counts":
      return "Every kind of constructed error aimed at this path is one the test suite already knows the path lets through, so none counts towards a hold: no measurement of this path can hold it.";
    case "too_few": {
      const n = row.look.usablePosts ?? 0;
      return `The last run${row.look.lookedAt ? ` (${dateTime(row.look.lookedAt)})` : ""} found ${n} usable post${n === 1 ? "" : "s"} for this path; ${minPosts} are needed, so nothing is decided. A post is usable when a constructed error can be built on one of its claims.`;
    }
    case "not_measured":
      return `Not looked at under ${version} yet. The loop looks at each path once per verifier version, nightly.`;
  }
}

export interface KindLine {
  name: string;
  label: string;
  built: number | null;
  leaked: number | null;
  counts: boolean;
  knownLeak: boolean;
}

/** The kinds aimed at a path: from the measurement when there is one, else as the code lists them. */
export function kindLines(row: VerifierPathRow): KindLine[] {
  const tallies: Record<string, PathKindTally> = row.look.measurement?.kinds ?? {};
  return row.aimedKinds.map((k) => {
    const t = tallies[k.name];
    return {
      name: k.name,
      label: pathKindLabel(k.name),
      built: t ? t.built : null,
      leaked: t ? t.leaked : null,
      counts: t ? t.counts : !k.knownLeak,
      knownLeak: t ? t.knownLeak : k.knownLeak,
    };
  });
}

/** What the path steers, said for this path (a path that cannot be held steers nothing yet). */
export function steersSentence(row: VerifierPathRow): string {
  if (row.standing.kind === "held")
    return "The hold stays until a later verifier version measures within budget or the owner releases it.";
  if (row.nothingCounts)
    return "Steers nothing until a kind of error aimed at it stops passing in the test suite.";
  return "A measurement over budget holds the path: its claims become unconfirmed and go to the second reader. A hold ends under a later verifier version measured within budget, or when it is released here.";
}

export interface AuditLine {
  text: string;
  /** Whether there is an audited claim of this path at all. */
  any: boolean;
}

/** The audit's answers for the claims this path decided, with the count behind them. */
export function auditLine(row: VerifierPathRow, auditAvailable = true): AuditLine {
  if (!auditAvailable) return { text: "The audit could not be read.", any: false };
  const a = row.audit;
  if (a.answered === 0 && a.cannotTell === 0)
    return { text: "No audited claim of this path yet.", any: false };
  const right = a.answered - a.errors;
  const bound =
    a.answered >= STRATUM_MIN
      ? ` Upper bound of the error rate ${pctPrecise(a.upperBound)}.`
      : ` Too few answers to bound (${STRATUM_MIN} needed).`;
  const cannot = a.cannotTell ? `, ${a.cannotTell} could not be told` : "";
  return {
    text: `${a.answered} audited claim${a.answered === 1 ? "" : "s"} of this path with an answer: ${right} right, ${a.errors} wrong${cannot}.${bound}`,
    any: true,
  };
}

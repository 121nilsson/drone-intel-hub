import { createHash } from "node:crypto";
import type { ProbeCheck, ProbeRow } from "@/shared/contracts/probe-repo";
import type { ProbeVariant } from "./probe-mutations";
import { questionOf } from "./probe-grade";

/**
 * Which stored probe results answer a question the probes still ask.
 *
 * An answer in the git corpus is corrected when it was wrong, and a reading graded against the old
 * one says nothing about the chain. Until 2026-12-28 it was counted for up to 30 days all the same:
 * the Shadowfin post expected its figures on "Shadowfin Enhanced", the answer was corrected on
 * 2026-12-17, and eleven "wrong" checks of 2026-12-13 stood on the page while the chain had been right.
 *
 * Every check is stored with a digest of its post and expected answer, so the question is known
 * exactly, and nothing is left out for how it came out: a check that was ok goes the same way.
 */

/** What a check asked: the digest of its fixture and the expected answer. */
export const questionDigest = (
  fx: ProbeVariant,
  c: Pick<ProbeCheck, "kind" | "family" | "semantic" | "expected">,
) =>
  createHash("sha256")
    .update(JSON.stringify([fx, c.kind, c.family, c.semantic, c.expected]))
    .digest("hex");

export interface AnswersInForce {
  /**
   * Whether a stored row counts. A seed check carries no digest and always does; so does a failed
   * probe, which graded nothing. A check with no digest is from before 2026-12-17, when they were
   * first stored: what it asked cannot be told.
   */
  counts(row: ProbeRow): boolean;
  /** The fixtures whose newest reading is of an answer no longer in force. */
  unread(rows: readonly ProbeRow[]): Set<string>;
}

export function answersInForce(fixtures: readonly ProbeVariant[]): AnswersInForce {
  const byId = new Map(fixtures.map((fx) => [fx.id, fx]));
  const counts = (r: ProbeRow): boolean => {
    if (r.fixtureKind === "seed" || r.kind === "error") return true;
    const fx = byId.get(r.fixtureId);
    return !!fx && !!r.checkDigest && questionOf(r.checkDigest) === questionDigest(fx, r);
  };
  return {
    counts,
    unread: (rows) => {
      const newest = new Map<string, ProbeRow[]>();
      for (const r of rows) {
        if (!byId.has(r.fixtureId)) continue;
        const seen = newest.get(r.fixtureId);
        if (!seen || r.probedAt > seen[0]!.probedAt) newest.set(r.fixtureId, [r]);
        else if (r.probedAt === seen[0]!.probedAt) seen.push(r);
      }
      return new Set([...newest].filter(([, read]) => !read.some(counts)).map(([id]) => id));
    },
  };
}

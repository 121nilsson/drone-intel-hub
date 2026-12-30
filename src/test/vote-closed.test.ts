import { describe, expect, it } from "vitest";
import {
  claimCounts,
  claimGrade,
  heldForItsFigure,
  readerObjects,
  readerVouches,
  voteClosed,
} from "@/entities/drone/claim-review";
import type { ClaimEntailment, Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { claimReason, reasonText } from "@/entities/drone/unconfirmed-reason";
import { verifyClaim } from "@/entities/drone/verification";
import { waitingByStratum } from "@/entities/drone/verifier-controls";
import { waitOf } from "@/features/autonomy/uncertain-claims";

const AT = "2026-12-30T00:00:00.000Z";
const entry = (id: string, name: string, specs: SpecAttribute[] = []): Drone =>
  ({ id, name, aliases: [], specs, updatedAt: AT }) as unknown as Drone;

/** The Shahed-136's range claim, quoting `sentence`, judged and then answered by the second reader. */
function judged(sentence: string, entailment?: Partial<ClaimEntailment>, over = {}): SpecClaim {
  const claim = {
    id: "c1",
    value: 40,
    unit: "km",
    raw: "40 km",
    evidence: sentence,
    source: "Outlet · https://o.example/1",
    sourceId: "o|1",
    date: AT,
    ...over,
  } as unknown as SpecClaim;
  const spec = {
    key: "range",
    label: "Range",
    semantic: "range.max",
    canonicalUnit: "km",
    claims: [claim],
  } as unknown as SpecAttribute;
  const own = entry("s136", "Shahed-136", [spec]);
  const verification = verifyClaim({
    drone: own,
    spec,
    claim,
    text: sentence,
    catalog: [own, entry("lancet", "Lancet-3")],
    at: AT,
  });
  return {
    ...claim,
    ...(verification ? { verification } : {}),
    ...(entailment ? { entailment: { independence: "checked", ...entailment } } : {}),
  } as SpecClaim;
}

const ONE_FLIGHT = "The Lancet-3 flew 40 km on Monday.";
const OTHER = "The Lancet-3 has a range of 40 km.";
const BOTH = "The Shahed-136 and the Lancet-3 differ, with a range of 40 km.";
const backed = { verdict: "supported", vote: true } as const;

describe("a sentence that names another system and not this one", () => {
  it("is not confirmed by the second reader's vote", () => {
    const c = judged(OTHER, backed);
    expect(c.verification!.decidedBy).toBe("identity.other_named");
    expect(voteClosed(c)).toBe(true);
    expect(readerVouches(c)).toBe(false);
    expect(claimCounts(c)).toBe(true);
    expect(claimGrade(c)).toBe("unconfirmed");
  });

  it("does not close the vote for a sentence that names both", () => {
    const c = judged(BOTH, backed);
    expect(c.verification!.decidedBy).toBe("identity.both_named");
    expect(voteClosed(c)).toBe(false);
    expect(claimGrade(c)).toBe("confirmed");
  });

  it("still leaves the count when the reader contradicts it with an objection", () => {
    const c = judged(OTHER, { verdict: "contradicted", span: "a range of 40 km", objection: true });
    expect(readerObjects(c)).toBe(true);
    expect(claimCounts(c)).toBe(false);
  });

  it("is confirmed by an analyst all the same", () => {
    const c = judged(OTHER, backed, { review: { verdict: "confirmed", at: AT } });
    expect(claimGrade(c)).toBe("confirmed");
  });

  it("is not called a figure that belongs to no system", () => {
    const c = judged(OTHER, backed);
    expect(heldForItsFigure(c)).toBe(false);
    expect(waitOf(c)).toBe("vote_closed");
    // Read or not, it does not promise a confirmation the reader cannot give.
    for (const claim of [c, judged(OTHER)]) {
      const reason = claimReason(claim)!;
      expect(reason).toEqual({
        why: "the sentence names another system and not this one",
        waitsFor: "vote_closed",
      });
      expect(reasonText(reason)).toMatch(/cannot confirm it yet/);
    }
  });

  it("says the figure is no property of the system where that is so as well", () => {
    const c = judged(ONE_FLIGHT, backed);
    expect(voteClosed(c) && heldForItsFigure(c)).toBe(true);
    expect(waitOf(c)).toBe("not_a_figure");
    expect(claimReason(c)!.waitsFor).toBe("new_report");
  });

  it("asks for no controls to earn a vote that would confirm nothing", () => {
    const unvoted = { verdict: "supported" } as const;
    const holding = (c: SpecClaim) =>
      waitingByStratum([
        entry("s136", "Shahed-136", [
          { key: "range", label: "Range", semantic: "range.max", claims: [c] } as never,
        ]),
      ]).size;
    expect(holding(judged(BOTH, unvoted))).toBe(1);
    expect(holding(judged(OTHER, unvoted))).toBe(0);
  });

  it("waits to be read, and an answer that does not back it is shown", () => {
    expect(waitOf(judged(OTHER))).toBe("to_read");
    expect(waitOf(judged(OTHER, { verdict: "contradicted", span: "40 km" }))).toBe("challenger");
    const missed = claimReason(judged(OTHER, { verdict: "not_found" }))!;
    expect(missed.waitsFor).toBe("new_report");
    expect(missed.reader).toMatch(/did not find it/);
  });
});

import { describe, expect, it } from "vitest";
import { effectOf } from "@/features/settings/threshold-effect";

const counts = {
  total: 1000,
  discarded: 550,
  escalated: 650,
  matched: 400,
  merged: 108,
  unmatched: 200,
  promoted: 1,
};

describe("what an extraction threshold does to the stored readings", () => {
  it("gives the share against the readings the threshold can act on", () => {
    expect(effectOf("autoMergeThreshold", 0.85, counts)).toBe(
      "At 0.85, 27% of the 400 that match a system merge automatically",
    );
    expect(effectOf("autoDiscardThreshold", 0.25, counts)).toContain("55% of the 1,000");
  });

  it("never rounds a few down to none, nor invents a share of nothing", () => {
    expect(effectOf("autoPromoteThreshold", 0.9, counts)).toContain("under 1% of the 200");
    expect(effectOf("autoMergeThreshold", 0.85, { ...counts, matched: 0, merged: 0 })).toContain(
      "No stored reading yet",
    );
  });
});

import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  countFlagged,
  fromFeedParams,
  isFlaggedPost,
  parseFeedSearchParams,
  toFeedSearch,
} from "@/features/dispatches/filters";

const base = { id: "a", sourceId: "s", sourceName: "S", externalId: "1", url: "", text: "t" };
const mk = (over: Partial<RawDispatch>): RawDispatch =>
  ({ ...base, createdAt: "2026-12-10T00:00:00Z", status: "processed", ...over }) as RawDispatch;

const flag = { at: "2026-12-10T00:00:00Z", patterns: ["ignore previous"] };

describe("feed flagged filter", () => {
  it("lists a flagged post, not a cleared one, not an unflagged one", () => {
    const flagged = mk({ id: "f", injectionSuspect: flag });
    const cleared = mk({
      id: "c",
      injectionSuspect: flag,
      injectionReview: { verdict: "cleared", at: "2026-12-11T00:00:00Z" },
    });
    const plain = mk({ id: "p" });
    expect([flagged, cleared, plain].filter(isFlaggedPost).map((d) => d.id)).toEqual(["f"]);
    expect(countFlagged([flagged, cleared, plain])).toBe(1);
  });

  it("round-trips through the URL so a link can open it", () => {
    expect(parseFeedSearchParams({ flagged: "1" })).toEqual({ flagged: "1" });
    expect(parseFeedSearchParams({ flagged: 1 })).toEqual({ flagged: "1" });
    expect(parseFeedSearchParams({ flagged: "0" })).toEqual({});
    const state = fromFeedParams({ flagged: "1", status: "failed" });
    expect(state.flagged).toBe(true);
    expect(toFeedSearch(state)).toEqual({ status: "failed", flagged: "1" });
    expect(toFeedSearch({ ...state, flagged: false })).toEqual({ status: "failed" });
    expect(fromFeedParams({}).flagged).toBe(false);
  });
});

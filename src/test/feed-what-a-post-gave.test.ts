import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import type { Procurement } from "@/entities/procurement/types";
import { alsoInText, duplicatesOf, foldDuplicates } from "@/features/dispatches/duplicates";
import { loadedRows, tabCounts } from "@/features/dispatches/feed-counts";
import { fromFeedParams, parseFeedSearchParams, toFeedSearch } from "@/features/dispatches/filters";
import {
  matchesGave,
  postGave,
  resultLine,
  resultsByPost,
} from "@/features/dispatches/post-results";
import { sourceStance } from "@/features/dispatches/source-stance";

const post = (id: string, sourceName: string, over: Partial<RawDispatch> = {}): RawDispatch => ({
  id,
  sourceId: sourceName,
  sourceName,
  externalId: id,
  url: `https://example.com/${id}`,
  text: "t",
  createdAt: "2026-12-20T00:00:00Z",
  status: "processed",
  ...over,
});

describe("what a post gave", () => {
  const claim = (state: string, value: number | string = 100) => ({
    value,
    raw: "100 km",
    source: "A",
    sourceId: "p",
    date: "2026-12-20T00:00:00Z",
    verification: { state, checks: [] },
  });
  const drone = {
    id: "a",
    name: "A",
    specs: [
      {
        key: "range",
        label: "Range",
        unit: "km",
        claims: [
          claim("verified"),
          claim("uncertain"),
          claim("rejected"),
          claim("verified", "n/a"),
        ],
      },
    ],
    reportedEvents: [
      { id: "t", kind: "test", sources: [{ sourceId: "p" }, { sourceId: "p" }] },
      // The incidents hold the strikes: counted there, not twice.
      { id: "s", kind: "strike", sources: [{ sourceId: "p" }] },
    ],
  } as unknown as Drone;
  const results = resultsByPost([drone], [{ id: "c", sourceId: "q" } as Procurement]);

  it("counts the figures that stand, the unconfirmed apart, and never a rejected one", () => {
    expect(results.get("p")).toEqual({ figures: 2, unconfirmed: 1, otherEvents: 1, contracts: 0 });
    expect(resultLine(postGave(results.get("p"), 1, 1))).toBe(
      "2 figures (1 unconfirmed) · 2 events · 1 system",
    );
    expect(resultLine(postGave(results.get("q"), 0, 0))).toBe("1 contract");
  });

  it("says so when it gave nothing, and does not when the events are not known", () => {
    expect(resultLine(postGave(undefined, 0, 0))).toBe("No figure, event or system");
    const unknown = postGave(undefined, undefined, 0);
    expect(resultLine(unknown)).toBe("events not known");
    expect(matchesGave(unknown, "nothing")).toBe(false);
  });

  it("filters by figure, event and nothing", () => {
    const p = postGave(results.get("p"), 0, 1);
    expect([matchesGave(p, "figure"), matchesGave(p, "event")]).toEqual([true, true]);
    expect(matchesGave(postGave(undefined, 0, 0), "nothing")).toBe(true);
    // One that only names a system still gave that.
    expect(matchesGave(postGave(undefined, 0, 1), "nothing")).toBe(false);
  });
});

describe("the same story in several outlets", () => {
  const original = post("o", "Militarnyi (UA RSS)");
  const copy = post("c", "Rybar", { status: "duplicate", duplicateOf: "o" });
  const again = post("d", "Militarnyi", { status: "duplicate", duplicateOf: "o" });

  it("is folded under the post it repeats, when that one is in the list", () => {
    expect(foldDuplicates([original, copy]).map((d) => d.id)).toEqual(["o"]);
    expect(foldDuplicates([copy]).map((d) => d.id)).toEqual(["c"]);
    expect(duplicatesOf([original, copy, again]).get("o")).toEqual([copy, again]);
  });

  it("counts other outlets, not another feed of the same one", () => {
    expect(alsoInText(original, [copy, again])).toBe("Also in 1 outlet");
    expect(alsoInText(original, [again])).toBe("Posted 1 more time by the same outlet");
  });
});

describe("the feed's tabs", () => {
  it("open on the relevant posts, and on all of them for a link that looks for one", () => {
    const status = (p: Record<string, string>) => fromFeedParams(p).status;
    expect(status({})).toBe("processed");
    expect(status({ q: "rybar|1" })).toBe("all");
    expect(status({ day: "2026-12-20" })).toBe("all");
    expect(status({ flagged: "1" })).toBe("all");
    expect(status({ q: "x", status: "processed" })).toBe("processed");
  });

  it("keep every filter in the address, and drop what it does not know", () => {
    const search = { status: "all", source: "s", language: "uk", period: "7", gave: "figure" };
    expect(toFeedSearch(fromFeedParams(parseFeedSearchParams(search)))).toEqual(search);
    expect(toFeedSearch(fromFeedParams({}))).toEqual({});
    expect(parseFeedSearchParams({ language: "sv", period: "30", gave: "x" })).toEqual({});
    expect(parseFeedSearchParams({ period: 7 })).toEqual({ period: "7" });
  });

  it("count the archive's rows, or one source of them", () => {
    const rows = [
      { sourceId: "a", status: "processed" as const, posts: 5000 },
      { sourceId: "b", status: "processed" as const, posts: 10 },
      { sourceId: "a", status: "irrelevant" as const, posts: 700 },
    ];
    expect(tabCounts(rows, "")).toMatchObject({ processed: 5010, irrelevant: 700, all: 5710 });
    expect(tabCounts(rows, "a")).toMatchObject({ processed: 5000, all: 5700, failed: 0 });
    expect(tabCounts(loadedRows([post("1", "a")]), "")).toMatchObject({ processed: 1, all: 1 });
  });
});

it("says whose word a source is, and nothing for one nobody has classified", () => {
  expect(sourceStance({ kind: "milblogger", alignment: "RU" })).toBe("milblogger, speaks for RU");
  expect(sourceStance({ kind: "analyst", alignment: "independent" })).toBe("analyst, independent");
  expect(sourceStance({})).toBe("");
  expect(sourceStance(undefined)).toBe("");
});

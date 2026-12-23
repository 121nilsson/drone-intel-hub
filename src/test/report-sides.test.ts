import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { sourceProfiles } from "@/entities/source/source-interest";
import type { MonitoredSource } from "@/entities/source/types";
import { loadedCounts, reportSides, sideOf } from "@/features/dossier/report-sides";

const source = (id: string, name: string, alignment?: string) =>
  ({ id, name, kind: "media", ...(alignment ? { alignment } : {}) }) as unknown as MonitoredSource;
const profiles = sourceProfiles([
  source("wire-rss", "Wire (RSS)", "UA"),
  source("wire-tg", "Wire (TG)"),
  source("rybar", "Rybar", "RU"),
  source("cit", "Conflict Team", "independent"),
  source("twz", "War Zone", "US"),
]);
const n = (sourceId: string, sourceName: string, posts: number) => ({
  sourceId,
  sourceName,
  posts,
});

describe("who reports about a system", () => {
  it("reads the side from the stored alignment and guesses none", () => {
    expect(["UA", "ru", "independent", "PL", undefined, " "].map(sideOf)).toEqual([
      "ukrainian",
      "russian",
      "independent",
      "other",
      "unset",
      "unset",
    ]);
  });

  it("counts posts by side and an outlet once however many feeds it has", () => {
    const r = reportSides(
      [
        n("wire-tg", "Wire (TG)", 3),
        n("wire-rss", "Wire (RSS)", 4),
        n("rybar", "Rybar", 2),
        n("cit", "Conflict Team", 1),
        n("twz", "War Zone", 1),
        n("found", "Found by a search", 5),
      ],
      profiles,
    );
    expect(r).toMatchObject({ posts: 16, outlets: 5 });
    expect(r.sides.map((s) => [s.id, s.posts, s.outlets.length])).toEqual([
      ["ukrainian", 7, 1],
      ["russian", 2, 1],
      ["independent", 1, 1],
      ["other", 1, 1],
      ["unset", 5, 1],
    ]);
    expect(r.sides[0]!.outlets).toEqual([{ name: "Wire", posts: 7 }]);
  });

  it("counts a loaded post once across the entries merged into the system", () => {
    const post = (sourceId: string, droneIds: string[]) =>
      ({ sourceId, sourceName: sourceId, droneIds }) as RawDispatch;
    expect(
      loadedCounts({ id: "one", viewOf: ["one", "two"] }, [
        post("a", ["one", "two"]),
        post("a", ["two"]),
        post("b", ["three"]),
      ]),
    ).toEqual([n("a", "a", 2)]);
  });
});

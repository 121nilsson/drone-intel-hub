import { afterEach, describe, expect, it, vi } from "vitest";
import { everyDay, wrongByDay } from "@/entities/media/filter-history";
import { RECORD_LENGTH } from "@/entities/media/junk-filter";
import {
  isSample,
  peopleDecided,
  standingFor,
  type DecidedPicture,
} from "@/entities/media/people-filter";
import type { ImageReading } from "@/entities/media/types";
import { pictureHistoryReport } from "@/shared/infra/media/picture-history.server";
import { nullJunkFilterRepo } from "@/shared/infra/null-repos/junkFilter";
import { nullKindCheckRepo } from "@/shared/infra/null-repos/kindCheck";
import { nullPeopleFilterRepo } from "@/shared/infra/null-repos/peopleFilter";
import { nullPictureHistoryRepo } from "@/shared/infra/null-repos/pictureHistory";
import { setServerServices } from "@/shared/infra/server-services.server";

const decided = (day: string, n: number, wrong = 0): DecidedPicture[] =>
  Array.from({ length: n }, (_, i) => ({
    at: `${day}T${String(i % 24).padStart(2, "0")}:00:00.000Z`,
    wrong: i < wrong,
  }));

describe("a filter's mistakes over time", () => {
  it("gives the record as it stood at the end of each day something was decided", () => {
    const days = wrongByDay([...decided("2027-01-04", 3, 1), ...decided("2027-01-02", 2, 1)]);
    expect(days.map((d) => [d.day, d.wrong, d.flagged])).toEqual([
      ["2027-01-02", 1, 2],
      ["2027-01-04", 2, 5],
    ]);
  });

  it("counts only the newest pictures of a long record", () => {
    const [, last] = wrongByDay([
      ...decided("2027-01-02", 50, 50),
      ...decided("2027-01-03", RECORD_LENGTH),
    ]);
    expect(last).toMatchObject({ flagged: RECORD_LENGTH, wrong: 0, low: 0 });
  });

  it("has all of the range over the limit exactly when the brake finds it proven over", () => {
    for (let wrong = 0; wrong <= 40; wrong++) {
      const [d] = wrongByDay(decided("2027-01-02", 40, wrong));
      expect(d!.low > 0.16).toBe(standingFor(40, wrong, 0.16) === "over budget");
      expect(d!.high <= 0.16).toBe(standingFor(40, wrong, 0.16) === "within budget");
    }
  });

  it("fills the days without a picture, over a new year", () => {
    expect(
      everyDay([{ day: "2027-01-01", pictures: 4 }], "2026-12-31", "2027-01-02").map((d) => [
        d.day,
        d.pictures,
      ]),
    ).toEqual([
      ["2026-12-31", 0],
      ["2027-01-01", 4],
      ["2027-01-02", 0],
    ]);
  });
});

describe("what the people filter's pictures turned out to be", () => {
  const ids = Array.from({ length: 50 }, (_, n) => n.toString(16).padStart(64, "0"));
  const sample = ids.filter(isSample);
  const picture = (id: string, kind: ImageReading["kind"], people = true, at = "2027-01-03") => ({
    id,
    screen: { version: 1, score: 1, people, at: "2027-01-02", run: "r" },
    reading: { at, kind } as ImageReading,
  });

  it("counts the flagged pictures of the sample that were read after the filter answered", () => {
    expect(
      peopleDecided([
        picture(sample[0]!, "people"),
        picture(sample[1]!, "system_photo"),
        picture(sample[2]!, "system_photo", false),
        picture(sample[3]!, "system_photo", true, "2027-01-01"),
        picture(
          ids.find((i) => !isSample(i))!,
          "system_photo",
        ),
      ]),
    ).toEqual([
      { at: "2027-01-03", wrong: false },
      { at: "2027-01-03", wrong: true },
    ]);
  });
});

describe("the report behind the charts", () => {
  afterEach(() => {
    setServerServices(null);
    vi.unstubAllEnvs();
  });

  it("begins all charts on the first day any filter has something, at most thirty days back", async () => {
    let since = "";
    const heldOut = { people: 1, caught: 1, others: 1, wrong: 0, hardware: 0, hardwareWrong: 0 };
    const version = (n: number, createdAt: string) => ({
      version: n,
      createdAt,
      heldOut,
      state: "acting" as const,
      model: "m",
      learned: { people: 1, others: 1, byAnalyst: 1 },
      stateAt: createdAt,
      replaces: null,
      reason: "",
    });
    setServerServices({
      peopleFilter: {
        ...nullPeopleFilterRepo,
        versions: async () => [
          version(2, "2026-12-30T04:48:00.000Z"),
          version(1, "2026-11-01T04:48:00.000Z"),
        ],
      },
      junkFilter: nullJunkFilterRepo,
      kindCheck: nullKindCheckRepo,
      pictureHistory: {
        ...nullPictureHistoryRepo,
        setAsidePerDay: async (s) => {
          since = s;
          return [{ filter: "junk", day: "2027-01-02", pictures: 5 }];
        },
      },
    });
    vi.stubEnv("IMAGE_FEATURES_URL", "");
    const r = await pictureHistoryReport(Date.parse("2027-01-02T23:30:00Z"));
    expect(since).toBe("2026-12-04");
    expect([r.from, r.to]).toEqual(["2026-12-30", "2027-01-02"]);
    expect(r.filters.map((f) => f.setAside.map((d) => d.pictures))).toEqual([
      [0, 0, 0, 0],
      [0, 0, 0, 5],
      [0, 0, 0, 0],
    ]);
    expect(r.filters[0]!.versions.map((v) => v.version)).toEqual([2]);
    expect(r.service).toEqual({ set: false, runs: [] });
  });
});

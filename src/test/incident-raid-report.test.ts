import { describe, expect, it } from "vitest";
import { parseRaidPost, raidsFrom, type RaidPost } from "@/entities/incident/raid-report";
import type { IncidentDraft } from "@/entities/incident/types";

const post = (
  text: string,
  publishedAt = "2026-12-20T07:00:00Z",
  over: Partial<RaidPost> = {},
) => ({
  id: "p1",
  sourceName: "Ukrinform",
  url: "https://example.org/1",
  text,
  publishedAt,
  createdAt: "2026-12-20T08:00:00Z",
  ...over,
});
const read = (text: string, publishedAt?: string) =>
  parseRaidPost(post(text, publishedAt)).reports.map((r) => [r.night, r.launched, r.stopped]);

describe("parseRaidPost", () => {
  it.each([
    [
      "the evening before, by its date",
      "Ukraine's air defense forces neutralized 230 of the 311 drones launched by Russian forces since the evening of December 19.",
      ["2026-12-20", 311, 230],
    ],
    [
      "a clock time on the evening before",
      "From 18:00 on Saturday, 19 December, the enemy launched 311 attacks using Shahed-type strike UAVs (125 of which were jet-powered). Air defence forces had shot down or neutralised 230 drones, Ukraine's air force said.",
      ["2026-12-20", 311, 230],
    ],
    [
      "a night by both its days",
      "Ukraine's Air Force said Russia launched 123 attack drones against Ukraine overnight on Dec. 19-20, beginning at 6 p.m. Air defenses had shot down or suppressed 93 Russian drones.",
      ["2026-12-20", 123, 93],
    ],
    [
      "missiles counted beside the drones",
      "Ukraine's air defense forces intercepted 25 cruise missiles and 92 drones launched by Russian forces from the evening of December 19.",
      ["2026-12-20", undefined, 92],
    ],
    [
      "the passive, with no number of drones launched",
      "Overnight, Russia attacked. The Ukrainian Air Force said 69 drones had been shot down or suppressed.",
      ["2026-12-20", undefined, 69],
    ],
    [
      "other targets counted before the drones",
      "Ukraine's Air Force: overnight air defenses had shot down or suppressed 99 enemy targets: three Kh-59/69 guided air-launched missiles and 96 Shahed-type drones (71 of them jet-powered).",
      ["2026-12-20", undefined, 96],
    ],
    [
      "a part of the drones named after the count",
      "Ukraine's Air Force said Russia launched 193 strike drones overnight. Air defenses suppressed 154 of them, including 58 Shahed-type drones.",
      ["2026-12-20", 193, 154],
    ],
    [
      "Russian wording",
      "ВВС Украины: в ночь на 20 декабря было выпущено 123 ударных БПЛА типа Shahed.",
      ["2026-12-20", 123, undefined],
    ],
  ])("reads %s", (_, text, want) => {
    expect(read(text)).toEqual([want]);
  });

  it("files a report a day late under its own night", () => {
    expect(
      read(
        "According to the Ukrainian Air Force, Russian forces launched 155 strike drones overnight into Friday.",
        "2026-11-28T09:00:00Z",
      ),
    ).toEqual([["2026-11-27", 155, undefined]]);
  });

  it.each([
    [
      "a week's total",
      "Ukraine's Air Force: overnight Russia attacked. Over the week Russia launched 1,600 drones at Ukraine.",
    ],
    [
      "Russia's own claim",
      "Ukraine's Air Force was silent. Overnight Russian air defenses shot down 85 Ukrainian drones.",
    ],
    [
      "one region",
      "Overnight, Ukraine's air defense forces shot down 24 drones over the Dnipropetrovsk region, Russia attacked.",
    ],
    [
      "an attack on one region",
      "Ukraine's Air Force: a drone assault on Vinnytsia region overnight injured six, with 24 drones shot down by Russia's foe.",
    ],
    ["one town", "Ukraine's Air Force: overnight Russia launched 40 drones at Kyiv."],
    ["a rough number", "Ukraine's Air Force: overnight Russia launched nearly 200 drones."],
    ["a post of nobody's count", "Overnight Russia launched 120 drones at Ukraine."],
    ["a handful", "Ukraine's Air Force: overnight Russia launched 12 drones."],
    ["an old night", "Ukraine's Air Force: on the night of 5 December Russia launched 120 drones."],
  ])("does not take %s for a night", (_, text) => {
    expect(read(text)).toEqual([]);
  });

  it("drops a report whose figures cannot both be right", () => {
    expect(
      read("Ukraine's Air Force: overnight Russia launched 90 drones. It shot down 120 drones."),
    ).toEqual([]);
  });
});

const NIGHT =
  "From 18:00 on Saturday, 19 December, the enemy launched 311 attacks using Shahed-type strike UAVs. Ukraine's air defence forces had shot down or neutralised 230 drones. A Shahed drone hit a depot in Sumy.";
const draft = (quote: string, over: Partial<IncidentDraft> = {}): IncidentDraft => ({
  kind: "strike",
  weapons: ["drone"],
  systems: [{ id: "geran", name: "Geran" }],
  reports: [
    {
      postId: "p1",
      source: "Ukrinform · u",
      quote,
      reportedOn: "2026-12-20",
      readBy: "extraction",
    },
  ],
  ...over,
});

describe("raidsFrom", () => {
  const nowhere = () => false;

  it("takes the pieces of a night off the list and names their systems on it", () => {
    const piece = draft("the enemy launched 311 attacks using Shahed-type strike UAVs");
    const hit = draft("A Shahed drone hit a depot in Sumy");
    const other = draft("the enemy launched 311 attacks using Shahed-type strike UAVs", {
      reports: [{ ...piece.reports[0]!, postId: "p2" }],
    });
    const { nights, rest } = raidsFrom([post(NIGHT)], [piece, hit, other], nowhere);
    expect(rest).toEqual([hit, other]);
    expect(nights).toMatchObject([
      { night: "2026-12-20", launched: 311, stopped: 230, systems: [{ id: "geran" }] },
    ]);
  });

  it("keeps a piece that has a place, and one that is not a strike or a shootdown", () => {
    const quote = "the enemy launched 311 attacks using Shahed-type strike UAVs";
    expect(raidsFrom([post(NIGHT)], [draft(quote)], () => true).rest).toHaveLength(1);
    expect(
      raidsFrom([post(NIGHT)], [draft(quote, { kind: "sighting" })], nowhere).rest,
    ).toHaveLength(1);
  });

  it("takes the figure most outlets give, and of a tie the higher one", () => {
    const say = (id: string, n: number, hour: number) =>
      post(
        `Ukraine's Air Force: overnight Russia launched ${n} drones.`,
        `2026-12-20T0${hour}:00:00Z`,
        {
          id,
          sourceName: id,
          url: `https://${id}.example/1`,
        },
      );
    const launched = (...p: RaidPost[]) => raidsFrom(p, [], nowhere).nights[0]!.launched;
    expect(launched(say("a", 120, 5), say("b", 120, 6), say("c", 130, 7))).toBe(120);
    expect(launched(say("a", 120, 5), say("c", 130, 7))).toBe(130);
    expect(launched(say("c", 130, 5), say("a", 120, 7))).toBe(130);
  });
});

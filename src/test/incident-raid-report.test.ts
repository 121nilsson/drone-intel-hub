import { describe, expect, it } from "vitest";
import { parseRaidPost, raidsFrom, type RaidPost } from "@/entities/incident/raid-report";
import type { IncidentDraft, PlaceResult } from "@/entities/incident/types";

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

describe("what is not the night's count", () => {
  const AF = "Ukraine's Air Force reported on the raid. Russian drones were launched again. ";
  it.each([
    ["Russia said its air defenses intercepted 141 drones overnight, including over Moscow."],
    ["Overnight, Ukraine attacked Moscow with 150 drones."],
    ["Overnight Kyiv launched 150 drones at Russian refineries."],
    ["From 07:00 to 18:30 on 19 December, Russia launched 139 attack drones; 120 were shot down."],
    ["In September Russia launched 810 drones in a single attack."],
    ["Overnight between 08:00 and 18:00 on 19 December the enemy attacked with 139 strike drones."],
    ["Overnight the SBU hit an oil refinery in Ryazan with 40 drones."],
    ["Overnight, volunteers equipped units with 300 drones."],
    ["Overnight 34 of the 52 jet drones among 57 stopped were the fast kind."],
  ])("%s", (s) => {
    expect(read(AF + s).filter(([, launched]) => launched !== undefined)).toEqual([]);
    expect(read(AF + s).filter(([, , stopped]) => stopped === 141 || stopped === 120)).toEqual([]);
  });

  it.each([
    "Минувшей ночью над регионами РФ сбито 132 украинских БПЛА, сообщило Минобороны. ВВС Украины молчат.",
    "Overnight Russia's Defense Ministry said it was attacked. Air defenses destroyed 141 drones, it said. The Ukrainian Air Force is silent.",
    "Overnight Iran attacked Kuwait with 97 drones and the Air Force said it intercepted 90 drones. Russia condemned the strikes.",
    "Повітряні Сили: з 07:00 до 18:30 19 грудня противник атакував 139 ударними БпЛА. Збито 120 дронів.",
  ])("does not take another side's or a day's count: %s", (text) => {
    expect(read(text)).toEqual([]);
  });

  it("reads the overnight count in a post about a daytime attack", () => {
    expect(
      read(
        "The daytime attack followed a separate overnight Russian assault across Ukraine involving Oniks missiles and 98 drones, according to the Ukrainian Air Force.",
      ),
    ).toEqual([["2026-12-20", 98, undefined]]);
  });

  it("reads one region's count as nobody's", () => {
    expect(read(AF + "In Kyiv region air defense shot down 34 drones overnight.")).toEqual([]);
  });

  it("does not carry a night over to a sentence of another date", () => {
    expect(
      read(
        "Ukraine's Air Force: on the night of 20 December Russia launched 154 drones. On 5 December they launched 300 drones.",
      ),
    ).toEqual([["2026-12-20", 154, undefined]]);
  });
});

describe("wordings of the count", () => {
  it.each([
    [
      "Повітряні Сили: у ніч на 20 грудня противник атакував 126 ударними БпЛА. Сили ППО збили 101 зі 126 дронів.",
      [["2026-12-20", 126, 101]],
    ],
    [
      "Russia launched 580 drones and two Kh-59 guided missiles from 18:00 on 19 December, and air defenses downed or suppressed 536 drones by 08:00, the Air Force reported. Ukraine was hit.",
      [["2026-12-20", 580, 536]],
    ],
  ])("%s", (text, want) => {
    expect(read(text)).toEqual(want);
  });
});

describe("raidsFrom", () => {
  const nowhere = (): PlaceResult => ({ unplaced: "no_place" });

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
    expect(
      raidsFrom([post(NIGHT)], [draft(quote)], () => ({ unplaced: "several_places" })).rest,
    ).toHaveLength(1);
    expect(
      raidsFrom([post(NIGHT)], [draft(quote, { kind: "sighting" })], nowhere).rest,
    ).toHaveLength(1);
  });

  it("keeps an event at places it cannot draw, and takes one that names the launch area", () => {
    const text =
      "Ukraine's Air Force: overnight on 20 December Russia launched 154 drones from the directions of Oryol and Kursk. Overnight 12 drones struck energy facilities in the Odesa and Mykolaiv regions of Ukraine.";
    const several = (): PlaceResult => ({ unplaced: "several_places" });
    const hit = draft("12 drones struck energy facilities in the Odesa and Mykolaiv regions", {
      placeText: "Odesa and Mykolaiv regions",
    });
    const launch = draft("Russia launched 154 drones from the directions of Oryol and Kursk", {
      placeText: "Oryol and Kursk",
    });
    expect(raidsFrom([post(text)], [hit, launch], several).rest).toEqual([hit]);
  });

  it.each([
    "From 18:00 on 19 December, drones struck 12 facilities in the Odesa and Mykolaiv regions",
    "Overnight debris from 11 downed drones hit homes in the Odesa and Mykolaiv regions",
    "Overnight drones launched from Kursk struck 12 facilities in the Odesa and Mykolaiv regions",
  ])("keeps what was struck: %s", (quote) => {
    const text = `Ukraine's Air Force: overnight on 20 December Russia launched 154 drones. ${quote}.`;
    const hit = draft(quote, { placeText: "Odesa and Mykolaiv regions" });
    expect(raidsFrom([post(text)], [hit], () => ({ unplaced: "several_places" })).rest).toEqual([
      hit,
    ]);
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

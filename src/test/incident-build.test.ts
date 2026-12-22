import { describe, expect, it } from "vitest";
import {
  buildIncidents,
  draftsFromReading,
  draftsFromSystems,
  incidentDay,
} from "@/entities/incident/build";
import { namesLaunchSite } from "@/entities/incident/launch-site";
import type { IncidentDraft } from "@/entities/incident/types";
import { weekdayBefore } from "@/entities/incident/stated-day";
import { weaponsIn } from "@/entities/incident/weapon";
import type { Drone, ReportedEvent } from "@/entities/drone/types";
import { gazetteer } from "@/shared/infra/incidents/gazetteer.server";

let n = 0;
function draft(over: Partial<IncidentDraft> & { on?: string; outlet?: string; quote?: string }) {
  const { on = "2026-12-10", outlet = `Outlet ${++n}`, quote = `quote ${++n}`, ...rest } = over;
  return {
    kind: "strike",
    weapons: ["drone"],
    placeText: "Kyiv",
    country: "UA",
    systems: [],
    reports: [
      {
        postId: `p${++n}`,
        source: `${outlet} · https://example.org/${n}`,
        quote,
        reportedOn: on,
        readBy: "extraction",
      },
    ],
    ...rest,
  } as IncidentDraft;
}
const build = (...d: IncidentDraft[]) => buildIncidents(d, gazetteer());

describe("buildIncidents", () => {
  it("joins two outlets on kind, place and day, across languages", () => {
    const got = build(
      draft({ date: "2026-12-09", weapons: ["missile"] }),
      draft({ date: "2026-12-09", placeText: "Київ" }),
    );
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ outlets: 2, weapons: ["missile", "drone"] });
  });

  it("one outlet twice is one outlet", () => {
    const got = build(
      draft({ date: "2026-12-09", outlet: "Same" }),
      draft({ date: "2026-12-09", outlet: "Same" }),
    );
    expect(got.map((i) => i.outlets)).toEqual([1]);
  });

  it.each([
    ["another day", { date: "2026-12-08" }],
    ["another kind", { date: "2026-12-09", kind: "shootdown" as const }],
    ["the region and not the town", { date: "2026-12-09", placeText: "Kyiv region" }],
    ["outside the town", { date: "2026-12-09", placeText: "near Kyiv" }],
  ])("keeps %s apart", (_, over) => {
    expect(build(draft({ date: "2026-12-09" }), draft(over))).toHaveLength(2);
  });

  it("an undated report joins the one dated incident of the day before", () => {
    const got = build(draft({ date: "2026-12-09" }), draft({ on: "2026-12-10" }));
    expect(got).toHaveLength(1);
    expect(got[0]!.date).toBe("2026-12-09");
  });

  it("an undated report that fits two dated incidents joins neither", () => {
    const got = build(
      draft({ date: "2026-12-09" }),
      draft({ date: "2026-12-10" }),
      draft({ on: "2026-12-10" }),
    );
    expect(got).toHaveLength(3);
  });

  it("two undated reports of different days are two incidents, of one day one", () => {
    expect(build(draft({ on: "2026-12-09" }), draft({ on: "2026-12-10" }))).toHaveLength(2);
    expect(build(draft({ on: "2026-12-10" }), draft({ on: "2026-12-10" }))).toHaveLength(1);
  });

  it("a report about another day does not join this day's strike", () => {
    const later = draft({ on: "2026-12-10", dateLabel: "two days ago" });
    expect(build(draft({ date: "2026-12-10" }), later)).toHaveLength(2);
    // A time of day says nothing against it.
    const evening = draft({ on: "2026-12-10", dateLabel: "in the evening" });
    expect(build(draft({ date: "2026-12-10" }), evening)).toHaveLength(1);
  });

  it("gives every incident its own id", () => {
    const quote = "Kyiv and its outskirts were hit twice";
    const got = build(
      draft({ quote, outlet: "O", date: "2026-12-08" }),
      draft({ quote, outlet: "O", placeText: "outskirts of Kyiv", date: "2026-12-08" }),
      draft({ quote, outlet: "O", placeText: "city of Kyiv", date: "2026-12-09" }),
    );
    expect(got).toHaveLength(3);
    expect(new Set(got.map((i) => i.id)).size).toBe(3);
  });

  it("a year alone joins nothing", () => {
    expect(build(draft({ date: "2026" }), draft({ date: "2026" }))).toHaveLength(2);
  });

  it("one sentence filed under two systems is one incident with both", () => {
    const report = {
      postId: "p",
      source: "O · https://example.org",
      quote: "Neptune and FP-5 hit the plant",
      reportedOn: "2026-12-10",
      readBy: "extraction" as const,
    };
    const shared = { placeText: "the plant", country: "RU", reports: [report] };
    const got = build(
      draft({ ...shared, systems: [{ id: "a", name: "A" }] }),
      draft({ ...shared, systems: [{ id: "b", name: "B" }] }),
    );
    expect(got).toHaveLength(1);
    expect(got[0]!.systems.map((s) => s.id)).toEqual(["a", "b"]);
    expect(got[0]!.reports).toHaveLength(1);
  });

  it("one sentence about two places is two incidents with their own ids", () => {
    const quote = "Strikes on Kyiv and Kharkiv";
    const got = build(
      draft({ quote, outlet: "O" }),
      draft({ quote, outlet: "O", placeText: "Kharkiv" }),
    );
    expect(new Set(got.map((i) => i.id)).size).toBe(2);
  });

  it("unplaced reports join only on the same wording and date", () => {
    const of = (over: object) => draft({ placeText: "a warehouse", ...over });
    expect(build(of({ date: "2026-12-09" }), of({ date: "2026-12-09" }))).toHaveLength(1);
    expect(build(of({}), of({}))).toHaveLength(2);
  });

  it("the extraction's system and the reader's place in one post are one incident", () => {
    const of = (over: object, quote: string, postId = "p") => {
      const d = draft({ quote, ...over });
      return { ...d, reports: d.reports.map((r) => ({ ...r, postId })) };
    };
    const quote = "Flamingo missiles hit a plant in Perm on Friday";
    const system = { placeText: undefined, systems: [{ id: "fp5", name: "FP-5" }] };
    const got = build(
      of(system as object, "Flamingo missiles hit a plant"),
      of({ placeText: "Perm", country: "RU" }, quote),
    );
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ place: { name: "Perm" }, systems: [{ id: "fp5" }] });
    // Two places in the overlapping text: which one the system hit is not said.
    expect(
      build(
        of(system as object, "Flamingo missiles hit a plant"),
        of({ placeText: "Perm", country: "RU" }, quote),
        of({ placeText: "Kazan", country: "RU" }, quote),
      ),
    ).toHaveLength(3);
  });

  it("leaves out what states neither place, country nor date", () => {
    const { placeText: _p, country: _c, ...bare } = draft({});
    expect(build(bare)).toHaveLength(0);
    expect(build({ ...bare, date: "2026-12-09" })).toHaveLength(1);
  });

  it("keeps an id when a later report joins", () => {
    const first = draft({ date: "2026-12-09", on: "2026-12-09" });
    const [before] = build(first);
    const [after] = build(first, draft({ date: "2026-12-09", on: "2026-12-11" }));
    expect(after!.id).toBe(before!.id);
  });
});

describe("a launch site is not where it hit", () => {
  it.each([
    ["Russia launched Iskander missiles from Russia's Bryansk region", "Bryansk region"],
    ["25 крылатых ракет из воздушного пространства Вологодской области", "Вологодская область"],
    ["The aircraft reached launch positions in the Bryansk region and fired", "Bryansk region"],
  ])("%s", (quote, placeText) => {
    expect(namesLaunchSite(quote, placeText)).toBe(true);
    expect(build(draft({ quote, placeText, country: "RU" }))[0]!.unplaced).toBe("launch_site");
  });

  it.each([
    ["Drones launched from Ukraine struck a plant in Bryansk", "Bryansk"],
    ["Дрони атакували завод у Брянську", "Брянськ"],
    ["A drone attack on Bryansk", "Bryansk"],
    ["Ukrainian forces hit a Shahed launch site near Tsymbulova", "Tsymbulova"],
    ["15 дронов с усиленной боевой частью атаковали Киев", "Киев"],
    ["С вечера дроны атакуют Саратов", "Саратов"],
    ["Уничтожена пусковая установка в Харькове", "Харькове"],
  ])("stays a target: %s", (quote, placeText) => {
    expect(namesLaunchSite(quote, placeText)).toBe(false);
  });
});

describe("weaponsIn", () => {
  it.each([
    ["A Shahed drone hit a school", ["drone"]],
    ["Ракета влучила в міст", ["missile"]],
    ["drones and missiles", ["drone", "missile"]],
    ["Авиабомба попала в дом", ["other"]],
    ["The plant was hit", ["not_stated"]],
  ])("%s", (text, want) => {
    expect(weaponsIn(text)).toEqual(want);
  });
});

describe("the drafts", () => {
  it("leaves out events that belong to no map", () => {
    const event = (kind: ReportedEvent["kind"]): ReportedEvent =>
      ({
        id: kind,
        kind,
        place: "Kyiv",
        sources: [{ source: "O · https://example.org", evidence: "q", date: "2026-12-10" }],
      }) as unknown as ReportedEvent;
    const drone = {
      id: "d",
      name: "D",
      reportedEvents: [event("strike"), event("test")],
    } as unknown as Drone;
    expect(draftsFromSystems([drone]).map((d) => d.kind)).toEqual(["strike"]);
  });

  it("a reading with only a launch place is not placed", () => {
    const post = {
      id: "p",
      sourceName: "O",
      url: "https://example.org",
      publishedAt: "2026-12-10T10:00:00Z",
      createdAt: "2026-12-10T11:00:00Z",
    };
    const [d] = draftsFromReading(post as never, [
      {
        kind: "strike",
        weapon: "drone",
        launchPlace: "Oryol",
        dateLabel: "yesterday",
        quote: "launched from Oryol",
      },
    ]);
    expect(d).toMatchObject({ date: "2026-12-09", launchOnly: true });
    expect(build(d!)[0]!.unplaced).toBe("launch_site");
  });
});

describe("one incident under several wordings of its place", () => {
  const system = (role?: "hit") => ({
    systems: [{ id: "fp-7", name: "FP-7", ...(role ? { role } : {}) }],
    single: ["fp-7"],
  });
  const kherson = { placeText: "Kherson region", date: "2026-12-22" };

  it("joins the strikes of one single system on one day when their places fit", () => {
    const got = build(
      draft({ ...kherson, ...system() }),
      draft({ placeText: "Skadovsk", date: "2026-12-22", ...system() }),
      draft({ placeText: "", country: "UA", date: "2026-12-22", ...system() }),
    );
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ outlets: 3, place: { name: "Skadovsk" } });
  });

  it.each([
    ["two towns", { placeText: "Odesa", date: "2026-12-22", ...system() }],
    ["another day", { ...kherson, date: "2026-12-21", ...system() }],
    ["a family", { placeText: "Skadovsk", date: "2026-12-22", systems: system().systems }],
    [
      "a shootdown",
      { placeText: "Skadovsk", date: "2026-12-22", kind: "shootdown" as const, ...system() },
    ],
  ])("keeps %s apart", (_, over) => {
    const town = { placeText: "Skadovsk", date: "2026-12-22" };
    const first =
      over.placeText === "Odesa" ? { ...town, ...system() } : { ...kherson, ...system() };
    const kind = "kind" in over ? { kind: over.kind } : {};
    expect(build(draft({ ...first, ...kind }), draft(over))).toHaveLength(2);
  });

  it("joins strikes nobody places only when the system is what was hit", () => {
    const nowhere = { placeText: "inside Russia", country: "RU", date: "2026-12-14" };
    const elsewhere = { ...nowhere, placeText: "on Russian territory" };
    expect(
      build(draft({ ...nowhere, ...system("hit") }), draft({ ...elsewhere, ...system("hit") })),
    ).toHaveLength(1);
    expect(
      build(draft({ ...nowhere, ...system() }), draft({ ...elsewhere, ...system() })),
    ).toHaveLength(2);
  });

  it("joins a post's region and town where their sentences overlap, not two of its towns", () => {
    const said = (quote: string, placeText: string) => {
      const d = draft({ placeText, date: "2026-12-22", quote });
      return { ...d, reports: d.reports.map((r) => ({ ...r, postId: "same", source: "S · u" })) };
    };
    expect(
      build(
        said("hit Skadovsk in the Kherson region", "Skadovsk"),
        said("hit Skadovsk in the Kherson region yesterday", "Kherson region"),
      ),
    ).toHaveLength(1);
    expect(
      build(said("hit Odesa and Skadovsk", "Odesa"), said("hit Odesa and Skadovsk", "Skadovsk")),
    ).toHaveLength(2);
  });
});

describe("weekdayBefore", () => {
  // 2026-12-10 is a Thursday.
  it.each([
    ["on Monday", "2026-12-07"],
    ["в понедельник", "2026-12-07"],
    ["у середу ввечері", "2026-12-09"],
    ["Thursday morning", "2026-12-10"],
    ["last Friday", undefined],
    ["Friday", undefined],
    ["from Monday to Wednesday", undefined],
    ["на прошлой неделе", undefined],
  ])("%s", (wording, want) => {
    expect(weekdayBefore(wording, "2026-12-10")).toBe(want);
  });
});

describe("incidentDay", () => {
  it.each([
    [{ date: "2026-12-09", reportedOn: "2026-12-10" }, "2026-12-09"],
    [{ reportedOn: "2026-12-10" }, "2026-12-10"],
    [{ date: "2026-12", reportedOn: "2026-12-10" }, "2026-12-10"],
    [{ date: "2026-07", reportedOn: "2026-12-10" }, "2026-07-01"],
    [{ date: "2019", reportedOn: "2026-12-10" }, "2019-01-01"],
  ])("%o", (i, want) => {
    expect(incidentDay(i)).toBe(want);
  });
});

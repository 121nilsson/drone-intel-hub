import { describe, expect, it } from "vitest";
import { buildIncidents, draftsFromReading } from "@/entities/incident/build";
import { systemRole } from "@/entities/incident/system-role";
import type { IncidentDraft, ReadIncident } from "@/entities/incident/types";
import { gazetteer } from "@/shared/infra/incidents/gazetteer.server";

/** Separate strikes that share a post, a day or a weapon stay separate. */

const DAY = "2026-12-20";
const extracted = (
  quote: string,
  placeText: string | undefined,
  over: Partial<IncidentDraft> = {},
): IncidentDraft => ({
  kind: "strike",
  weapons: [],
  ...(placeText ? { placeText } : {}),
  systems: [],
  reports: [
    {
      quote,
      source: `S · https://s.example/${quote.length}`,
      postId: "a",
      reportedOn: DAY,
      readBy: "extraction",
    },
  ],
  ...over,
});
const readBy = (postId: string, ...items: Partial<ReadIncident>[]) =>
  draftsFromReading(
    {
      id: postId,
      sourceName: "S",
      url: "https://s.example/1",
      publishedAt: `${DAY}T08:00:00Z`,
      createdAt: `${DAY}T08:00:00Z`,
    },
    items.map((i) => ({
      kind: "strike",
      weapon: "drone",
      country: "UA",
      quote: "",
      ...i,
    })) as ReadIncident[],
  );
const places = (drafts: IncidentDraft[]) =>
  buildIncidents(drafts, gazetteer()).map((i) => i.placeText ?? "");

const NEPTUNE = { id: "neptune", name: "Neptune" };
const FP1 = { id: "fp-1", name: "FP-1" };
let post = 0;
const strike = (
  placeText: string | undefined,
  systems: IncidentDraft["systems"],
  over: object = {},
) => {
  const d = extracted(`report ${++post} of a strike`, placeText, {
    country: "RU",
    systems,
    single: systems.map((s) => s.id),
    ...over,
  });
  return { ...d, reports: d.reports.map((r) => ({ ...r, postId: `n${post}` })) };
};

describe("one post", () => {
  it("does not join two towns through the region they lie in", () => {
    const drafts = [
      extracted("Drones attacked the Kherson region", "Kherson region"),
      ...readBy(
        "a",
        { place: "Skadovsk", quote: "Skadovsk was hit" },
        { place: "Beryslav", quote: "Beryslav was hit" },
      ),
    ];
    expect(places(drafts)).toHaveLength(3);
    expect(places([...drafts].reverse())).toHaveLength(3);
  });

  it("does not join two places the reader told apart", () => {
    const found = places([
      extracted("Kyiv was struck at night", "Kyiv"),
      ...readBy(
        "a",
        { place: "Kyiv", quote: "Kyiv was struck" },
        { place: "Brovary", quote: "Brovary was struck" },
      ),
    ]);
    expect(found.sort()).toEqual(["Brovary", "Kyiv"]);
  });
});

describe("one post, continued", () => {
  it("does not join the town the reader left out to the one it found", () => {
    const found = places([
      extracted("Shahed hit Kyiv", "Kyiv"),
      extracted("Shahed hit Brovary", "Brovary"),
      ...readBy("a", { place: "Kyiv", quote: "hit Kyiv" }),
    ]);
    expect(found.sort()).toEqual(["Brovary", "Kyiv"]);
  });
});

describe("one system on one day", () => {
  it("joins a strike without a place to the one with", () => {
    expect(places([strike("Taganrog", [NEPTUNE]), strike(undefined, [NEPTUNE])])).toEqual([
      "Taganrog",
    ]);
  });

  it("joins two objects nobody can draw to the region they are said to lie in", () => {
    const ua = { country: "UA" };
    const found = places([
      strike("Kherson region", [NEPTUNE], ua),
      strike("Poseidon and Tavria recreation centers, Kherson region", [NEPTUNE], ua),
    ]);
    expect(found).toHaveLength(1);
  });

  it("does not join two towns through a report that names both systems", () => {
    const found = places([
      strike(undefined, [NEPTUNE, FP1]),
      strike("Taganrog", [NEPTUNE]),
      strike("Ryazan", [FP1]),
    ]);
    expect(found).toEqual(expect.arrayContaining(["Taganrog", "Ryazan"]));
  });

  it("does not join a place it cannot draw, or a strike of some other day", () => {
    const at = strike("Taganrog", [NEPTUNE]);
    expect(places([at, strike("frigate Admiral Essen", [NEPTUNE])])).toHaveLength(2);
    expect(places([at, strike("Oryol and Millerovo", [NEPTUNE])])).toHaveLength(2);
    expect(places([at, strike(undefined, [NEPTUNE], { dateLabel: "last week" })])).toHaveLength(2);
  });
});

describe("systemRole", () => {
  it.each([
    ["НРТК ВСУ уничтожен ударом расчета РУК «Ланцет»", "Ланцет"],
    ["уничтоженные с помощью барражирующих боеприпасов «Ланцет»", "Ланцет"],
    ["поражения танков ВСУ с бортовых камер барражирующих боеприпасов «Ланцет»", "Ланцет"],
    ["a strike on Kyiv involving Kinzhal", "Kinzhal"],
    ["The refinery was struck when FP-1 drones flew over", "FP-1"],
    ["Ukraine struck a Shahed launch site", "Shahed"],
    ["Танк уничтожен дроном «Ланцет»", "Ланцет"],
    ["Склад уничтожен комплексом «Искандер»", "Искандер"],
    ["Танк уничтожен «Ланцетом»", "Ланцет"],
    ["Russian strike drone Geran-2 crashed into a house in Kyiv", "Geran-2"],
    ["Ukraine used long-range strike drones FP-1 against the refinery", "FP-1"],
    ["Neptune missiles flew in and the depot was hit", "Neptune"],
  ])("does not say a system was hit: %s", (quote, name) => {
    expect(systemRole("strike", quote, [name])).toBeUndefined();
  });
  it.each([
    ["Перехваты с помощью БпЛА «Молния-ПВО»", "Молния-ПВО"],
    ["Ukraine shot down a drone the Patriot crew tracked", "Patriot"],
    ["Шахед перехоплено дроном «Стінг»", "Стінг"],
    ["Дрон сбит ЗРК «Бук-М3»", "Бук-М3"],
    ["Дрон збито розрахунком «Гепарда»", "Гепарда"],
  ])("does not say a system was shot down: %s", (quote, name) => {
    expect(systemRole("shootdown", quote, [name])).toBeUndefined();
  });
  it.each([
    ["Drones destroyed two Russian S-400 launchers", "S-400"],
    ["знищено російський ЗРК «Бук»", "Бук"],
    ["A P-18 radar in Crimea was destroyed", "P-18"],
    ["the destruction of a Buk-M3 surface-to-air missile system", "Buk-M3"],
  ])("says a system was hit: %s", (quote, name) => {
    expect(systemRole("strike", quote, [name])).toBe("hit");
  });
  it.each([
    ["збили 12 дронів «Шахед»", "Шахед"],
    ["Air defence shot down a Russian Ka-52 helicopter", "Ka-52"],
  ])("says a system was shot down: %s", (quote, name) => {
    expect(systemRole("shootdown", quote, [name])).toBe("shot_down");
  });
});

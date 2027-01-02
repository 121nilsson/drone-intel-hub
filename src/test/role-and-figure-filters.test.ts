import { describe, expect, it } from "vitest";
import {
  FIGURE_MEASURES,
  figureFilterText,
  formatFigureFilter,
  measuredFigure,
  meetsFigure,
  parseFigureFilter,
} from "@/entities/drone/figure-filter";
import { ROLES, roleFacetsOf, rolesIn, rolesOf } from "@/entities/drone/role-class";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import {
  fromSearchParams,
  parseCatalogSearchParams,
  toCatalogSearch,
} from "@/features/catalog/catalog-state";
import { typedBound, withBound } from "@/features/catalog/figure-bounds";
import type { CatalogFacets } from "@/shared/contracts/repository";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

const roles = (name: string, ...texts: string[]) =>
  rolesIn(
    [name],
    texts.map((text, i) => ({ text, source: `Outlet ${i} · https://example.org/${i}` })),
  ).map((r) => r.role);

describe("a system's role, from what the reports call it", () => {
  it.each([
    ["Eren", "It was hit by an AI-guided Eren loitering munition.", "one_way_attack"],
    ["Ayaz", "Turkey showed Ayaz, a turbojet-powered kamikaze drone.", "one_way_attack"],
    ["Babka", "Німеччина закуповує розвідувальні безпілотники Babka.", "reconnaissance"],
    ["Блиск", "Лазерна установка «Блиск» заступила на чергування.", "directed_energy"],
    ["Damba", "У Литві запустять виробництво РЕБ Damba.", "jammer"],
    ["Bars", "Ukraine already has Bars interceptor drones.", "interceptor"],
    ["Protector", "Разведывательно-ударный беспилотник Protector вышел в море.", "strike"],
  ])("%s", (name, text, role) => {
    expect(roles(name, text)).toContain(role);
  });

  it("does not take the role of what the system fought", () => {
    expect(roles("Patriot", "Patriot shot down a reconnaissance drone.")).toEqual([]);
    expect(roles("Lancet", "A jammer stopped the Lancet over the town.")).toEqual([]);
  });

  it.each([
    ["Герань-5", "Українські військові збили «Герань-5» дроном-перехоплювачем на курсі."],
    ["Герань-2", "Бійці знищили Герань-2 зенітним комплексом Gepard."],
    ["Shahed", "Під час випробувань ударних безпілотників Shahed лазер уражав камеру."],
    ["Shahed", "The firm sells anti-Shahed interceptor drones."],
    ["Lancet", "They destroyed a radar (Lancet strike, video)."],
    ["F-35", "The F-35's radar was upgraded."],
  ])("does not give %s the role of what was used against it or built into it", (name, text) => {
    const counter = ["interceptor", "air_defence", "directed_energy", "detection", "jammer"];
    expect(roles(name, text).filter((r) => counter.includes(r))).toEqual([]);
  });

  it("withholds a role against drones from a drone called something else at least as often", () => {
    const strike = "The Shahed-136 attack drone hit a depot.";
    const hunter = "Ukraine ordered thousands of Shahed-136 interceptor drones.";
    expect(roles("Shahed-136", strike, hunter)).toEqual(["strike"]);
    expect(
      roles("Bars", "The Bars strike drone.", "Bars interceptors.", "Bars interceptors."),
    ).toEqual(["interceptor", "strike"]);
  });

  it("quotes the report word for word", () => {
    const text = "The navy's Optical Interdictor (ODIN) laser and Ukraine's ODIN laser were shown.";
    expect(rolesIn(["ODIN"], [{ text }])[0]?.quote).toBe(text);
  });

  it("does not call an anti-drone cannon a jammer", () => {
    expect(roles("ZAK-30", "The 30 mm ZAK-30 anti-drone gun was shown.")).not.toContain("jammer");
  });

  it("does not read a laser-guided rocket as a laser weapon", () => {
    expect(roles("Aculeus", "The new Aculeus laser guided 68 mm rocket.")).toEqual([]);
    expect(roles("Aculeus", "The new Aculeus laser-guided rocket.")).toEqual([]);
  });

  it("keeps a strike drone apart from a one-way one", () => {
    expect(roles("Akinci", "The Akinci strike drone returned to base.")).toEqual(["strike"]);
  });

  it("does not read reach as a strike role", () => {
    expect(roles("Gerbera", "The Gerbera, a low-cost long-range drone, was found.")).toEqual([]);
  });

  it("reads the reports, not the notes a model left in the history", () => {
    const entry = {
      name: "Viper",
      aliases: [],
      specs: [],
      evolution: [
        {
          date: "2026-12-01",
          kind: "mention",
          description: "Merged intake: not VIPER (report describes the Viper interceptor drone).",
          source: "Outlet · https://example.org/1",
        },
      ],
      summary: "Viper unveiled.",
    } as unknown as Drone;
    expect(rolesOf(entry)).toEqual([]);
    expect(roleFacetsOf(entry)).toEqual(["none"]);
  });

  it("counts an outlet once and puts the best supported role first", () => {
    const read = rolesIn(
      ["Sting"],
      [
        { text: "The Sting FPV drone was shown.", source: "A · https://a.org/1" },
        { text: "The Sting interceptor drone flew.", source: "A · https://a.org/2" },
        { text: "The Sting interceptor drone flew again.", source: "A · https://a.org/3" },
        { text: "Sting interceptors are ordered.", source: "B · https://b.org/1" },
      ],
    );
    expect(read.map((r) => [r.role, r.outlets])).toEqual([
      ["interceptor", 2],
      ["fpv", 1],
    ]);
  });
});

const claim = (value: number | string, unit: string, over: Partial<SpecClaim> = {}): SpecClaim => ({
  value,
  raw: `${value} ${unit}`,
  sourceUnit: unit,
  source: "Outlet · https://example.org/1",
  evidence: `It has a figure of ${value} ${unit}.`,
  date: "2026-12-01",
  ...over,
});
const spec = (key: string, unit: string, ...claims: SpecClaim[]): SpecAttribute => ({
  key,
  label: key,
  unit,
  claims,
  discoveredBy: "ai",
});
const system = (...specs: SpecAttribute[]) => ({ specs });
const filter = (text: string) => parseFigureFilter(text)!;

describe("finding systems by a figure", () => {
  const far = system(spec("max_range", "km", claim(1000, "km")));

  it("includes both bounds and leaves out what lies outside", () => {
    expect(meetsFigure(far, filter("range:1000.."))).toBe(true);
    expect(meetsFigure(far, filter("range:..1000"))).toBe(true);
    expect(meetsFigure(far, filter("range:1001.."))).toBe(false);
    expect(meetsFigure(far, filter("range:..999"))).toBe(false);
  });

  it("never matches a system without a figure, whichever bound is asked", () => {
    expect(meetsFigure(system(), filter("range:..5000"))).toBe(false);
  });

  it("reads hours against a figure kept in minutes", () => {
    const long = system(spec("endurance", "h", claim(10, "h")));
    expect(meetsFigure(long, filter("endurance:10.."))).toBe(true);
    expect(meetsFigure(long, filter("endurance:11.."))).toBe(false);
  });

  it("does not let an analyst-rejected figure match", () => {
    const review = { verdict: "rejected", at: "2026-12-02", by: "analyst" } as const;
    const gone = system(spec("max_range", "km", claim(1000, "km", { review })));
    expect(meetsFigure(gone, filter("range:500.."))).toBe(false);
  });

  it("knows a stated span by its ends, not its midpoint", () => {
    const span = system(spec("max_range", "km", claim("100–500", "km")));
    expect(meetsFigure(span, filter("range:300.."))).toBe(false);
    expect(meetsFigure(span, filter("range:..300"))).toBe(false);
    expect(meetsFigure(span, filter("range:100..500"))).toBe(true);
  });

  it("lets a narrower scoped figure speak only when there is no plain one", () => {
    const low = { ...spec("max_range", "km", claim(40, "km")), scope: "low altitude" };
    const plain = spec("operational_range", "km", claim(400, "km"));
    expect(meetsFigure(system(low, plain), filter("range:300.."))).toBe(true);
    expect(measuredFigure(system(low), filter("range:1..").measure)?.shown.label).toContain(
      "low altitude",
    );
  });

  it("counts a figure nothing has checked as not confirmed", () => {
    const unchecked = system(spec("max_range", "km", claim(1000, "km")));
    expect(meetsFigure(unchecked, filter("range:500.."))).toBe(true);
    expect(meetsFigure(unchecked, filter("range:500.."), true)).toBe(false);
    const review = { verdict: "confirmed", at: "2026-12-02", by: "analyst" } as const;
    const vouched = system(
      spec("max_range", "km", claim(1000, "km")),
      spec("operational_range", "km", claim(900, "km", { review })),
    );
    // The best figure is unchecked; the confirmed one behind it answers.
    expect(meetsFigure(vouched, filter("range:950..5000"), true)).toBe(false);
    expect(meetsFigure(vouched, filter("range:500.."), true)).toBe(true);
  });

  it("leaves an unconfirmed figure out only when asked to", () => {
    const verification = {
      state: "uncertain",
      checks: [],
      confidence: 0,
      coverage: 0,
      independentSources: 1,
      verifierVersion: "t",
      at: "2026-12-02",
    } as const;
    const loose = system(
      spec("max_range", "km", claim(1000, "km", { verification: { ...verification, checks: [] } })),
    );
    expect(meetsFigure(loose, filter("range:500.."))).toBe(true);
    expect(meetsFigure(loose, filter("range:500.."), true)).toBe(false);
  });
});

describe("a figure filter in the URL", () => {
  it("round-trips with the role and the confirmed choice", () => {
    const params = { role: "strike,fpv", fig: "range:500..,speed:..200", figok: "1" };
    expect(parseCatalogSearchParams(toCatalogSearch(fromSearchParams(params)))).toEqual(params);
  });

  it("reads a hand-written =1, which the router hands over as a number", () => {
    expect(parseCatalogSearchParams({ figok: 1, fiber: 1 })).toEqual({ figok: "1", fiber: "1" });
  });

  it("keeps one filter per measure and drops unknown ones", () => {
    const { facets } = fromSearchParams({ fig: "range:500..,range:..1000,lift:5.." });
    expect(facets.figures).toEqual(["range:..1000"]);
  });

  it("drops the confirmed choice when no figure is asked for", () => {
    expect(toCatalogSearch(fromSearchParams({ figok: "1" }))).toEqual({});
  });

  it("refuses what it does not know", () => {
    for (const bad of ["range:..", "range:x..", "lift:5..", "range:5", "range:1e9..", ""])
      expect(parseFigureFilter(bad)).toBeUndefined();
  });

  it("writes every measure so that it reads back", () => {
    for (const measure of FIGURE_MEASURES) {
      const f = { measure, min: 0.5, max: 20 };
      expect(parseFigureFilter(formatFigureFilter(f))).toEqual(f);
    }
    expect(figureFilterText(filter("range:500.."))).toBe("Range ≥ 500 km");
  });
});

describe("typing a bound", () => {
  const range = FIGURE_MEASURES[0]!;
  it("reads a decimal comma and spaces, and refuses other text", () => {
    expect(typedBound("1 000,5")).toBe(1000.5);
    expect(typedBound("1,5")).toBe(1.5);
    expect(typedBound("0,125")).toBe(0.125);
    expect(typedBound(" ")).toBeUndefined();
    expect(typedBound("far")).toBeNull();
    expect(typedBound("-5")).toBeNull();
  });
  it("reads thousands written as the pages write them", () => {
    expect(typedBound("1,500")).toBe(1500);
    expect(typedBound("25,000")).toBe(25_000);
    expect(typedBound("1,500,000")).toBe(1_500_000);
    expect(typedBound("1,500.5")).toBe(1500.5);
    expect(typedBound("1,50,000")).toBeNull();
  });
  it("raises both bounds one after the other, and drops an emptied filter", () => {
    const on = withBound([], range, "min", 500);
    const both = withBound(
      withBound([{ measure: range, min: 100, max: 500 }], range, "min", 600),
      range,
      "max",
      1000,
    );
    expect(both).toEqual([{ measure: range, min: 600, max: 1000 }]);
    expect(withBound(on, range, "min", undefined)).toEqual([]);
  });
});

describe("the catalogue's search", () => {
  it("needs every bound and any one of the roles", () => {
    const repo = new LocalDroneRepository();
    const names = (f: CatalogFacets) => repo.search("", f).map((d) => d.id);
    const far = names({ figures: ["range:1000.."] });
    expect(far).toContain("geran-2");
    expect(names({ figures: ["range:1000..", "range:..1"] })).toEqual([]);
    expect(names({ figures: ["range:1.."], confirmedFigures: true })).toEqual([]);
    const known = names({ roles: [...ROLES] });
    expect(known.length + names({ roles: ["none"] }).length).toBe(names({}).length);
  });
});

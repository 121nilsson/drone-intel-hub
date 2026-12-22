import { describe, expect, it } from "vitest";
import { dossierTab, DOSSIER_SECTIONS, DOSSIER_TABS } from "@/features/dossier/dossier-sections";
import { reportCoverage } from "@/features/dossier/report-coverage";
import { rangeText } from "@/features/dossier/family-figures-text";
import type { FamilyAttribute } from "@/entities/drone/family-figures";
import type { Drone } from "@/entities/drone/types";
import type { RawDispatch } from "@/entities/dispatch/types";

describe("dossier navigation", () => {
  it("keeps every section addressable through the seven views, including legacy hash links", () => {
    expect(DOSSIER_TABS).toHaveLength(7);
    for (const tab of DOSSIER_TABS) expect(dossierTab(tab.id)).toBe(tab.id);
    expect(DOSSIER_SECTIONS).toHaveLength(16);
    for (const section of DOSSIER_SECTIONS) expect(dossierTab("#" + section.id)).toBe(section.tab);
    expect(dossierTab("##variants")).toBe("identity");
    expect(dossierTab("#claims")).toBe("history");
    expect(dossierTab("missing")).toBe("overview");
  });
});

describe("reporting coverage", () => {
  it("does not promote a single variant's text to a shared family figure", () => {
    const family = {
      lines: [{ consensus: { display: "Jet" } }, { consensus: { display: "Piston" } }],
    } as FamilyAttribute;
    expect(rangeText(family)).toBe("Varies by variant");
    family.lines[1]!.consensus.display = "Jet";
    expect(rangeText(family)).toBe("Jet");
  });
  it("counts posts once across merged entries, folds feeds by outlet and distinguishes unclassified sources", () => {
    const drone = {
      id: "one",
      origin: "UA",
      viewOf: ["one", "two"],
      specs: [{ claims: [{ source: "Archived source" }] }],
    } as Drone;
    const post = (sourceName: string, day: string, droneIds: string[]) =>
      ({ sourceId: sourceName, sourceName, createdAt: "2026-01-" + day, droneIds }) as RawDispatch;
    const posts = [
      post("Wire (RSS)", "01", ["one", "two"]),
      post("Wire (TG)", "02", ["two"]),
      post("Local", "03", ["one"]),
      post("Other", "04", ["one"]),
      post("Elsewhere", "06", ["three"]),
    ];
    const profiles = {
      byOutlet: new Map(),
      byId: new Map([
        ["Wire (TG)", { name: "Wire", alignment: "GB" }],
        ["Local", { name: "Local", alignment: "UA" }],
      ]),
    };
    const c = reportCoverage(drone, posts, profiles);
    expect(c).toMatchObject({ reports: 4, thirdParty: 1, unknown: 1 });
    expect(c.last.slice(0, 10)).toBe("2026-01-04");
    expect(c.sources.map((s) => s.post.sourceName)).toEqual(["Other", "Local", "Wire (TG)"]);
    expect(reportCoverage(drone, [], profiles)).toMatchObject({
      reports: 0,
      specSources: 1,
      sources: [],
      last: "",
    });
  });
});

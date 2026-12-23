import { describe, expect, it } from "vitest";
import {
  dossierTab,
  dossierTarget,
  DOSSIER_SECTIONS,
  DOSSIER_TABS,
} from "@/features/dossier/dossier-sections";
import { latestReport } from "@/features/dossier/report-coverage";
import { rangeText } from "@/features/dossier/family-figures-text";
import type { FamilyAttribute } from "@/entities/drone/family-figures";
import type { RawDispatch } from "@/entities/dispatch/types";

describe("dossier navigation", () => {
  it("keeps every section addressable through the seven views, including legacy hash links", () => {
    expect(DOSSIER_TABS).toHaveLength(7);
    for (const tab of DOSSIER_TABS) expect(dossierTab(tab.id)).toBe(tab.id);
    expect(DOSSIER_SECTIONS).toHaveLength(15);
    for (const section of DOSSIER_SECTIONS) expect(dossierTab("#" + section.id)).toBe(section.tab);
    expect(dossierTab("##variants")).toBe("identity");
    // The claim timeline became part of what changed the picture.
    expect(dossierTab("#claims")).toBe("history");
    expect(dossierTarget("#claims")).toBe("timeline");
    expect(dossierTab("missing")).toBe("overview");
  });
});

describe("figures by variant", () => {
  it("does not promote a single variant's text to a shared family figure", () => {
    const family = {
      lines: [{ consensus: { display: "Jet" } }, { consensus: { display: "Piston" } }],
    } as FamilyAttribute;
    expect(rangeText(family)).toBe("Varies by variant");
    family.lines[1]!.consensus.display = "Jet";
    expect(rangeText(family)).toBe("Jet");
  });
});

describe("the latest report", () => {
  it("is the newest post about the system or an entry merged into it", () => {
    const post = (day: string, droneIds: string[]) =>
      ({ sourceId: "s", sourceName: "S", createdAt: "2026-01-" + day, droneIds }) as RawDispatch;
    const drone = { id: "one", viewOf: ["one", "two"] };
    const posts = [post("01", ["one"]), post("04", ["two"]), post("06", ["three"])];
    expect(latestReport(drone, posts).slice(0, 10)).toBe("2026-01-04");
    expect(latestReport(drone, [])).toBe("");
  });
});

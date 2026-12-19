import { describe, expect, it } from "vitest";
import { placementOf, verdictFor } from "@/entities/media/placement";
import type { ImageReading, MediaAsset } from "@/entities/media/types";

const reading = (r: Partial<ImageReading>): ImageReading => ({
  at: "2026-12-10T00:00:00Z",
  model: "m",
  promptVersion: "p",
  kind: "system_photo",
  graphic: false,
  text: "",
  regions: [],
  ...r,
});

const asset = (extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id: "a".repeat(64),
  mime: "image/jpeg",
  bytes: 1,
  width: 400,
  height: 400,
  thumb: false,
  storedAt: "2026-12-01T00:00:00Z",
  firstDispatchId: "d1",
  ...extra,
});

const LANCET = new Set(["lancet"]);
const SHAHED = new Set(["shahed"]);
const NONE = new Set<string>();
const shows = (droneId: string, more: object = {}) => ({
  resembles: { droneId, name: droneId[0]!.toUpperCase() + droneId.slice(1), why: "wings", ...more },
});

describe("placementOf: the reader places the picture", () => {
  it("shows a picture nobody has read, and one the reader says is this system", () => {
    expect(placementOf(asset(), LANCET, SHAHED).setAside).toBe(false);
    expect(placementOf(undefined, LANCET, SHAHED).setAside).toBe(false);
    const own = asset({ reading: reading(shows("lancet")) });
    expect(placementOf(own, LANCET, SHAHED).setAside).toBe(false);
  });

  it("sets aside a picture of people", () => {
    const p = placementOf(asset({ reading: reading({ kind: "people" }) }), LANCET, NONE);
    expect(p).toMatchObject({ setAside: true, by: "reader" });
  });

  it("keeps a picture of people the reader says shows this system (a soldier holding it)", () => {
    const a = asset({ reading: reading({ kind: "people", ...shows("lancet") }) });
    expect(placementOf(a, LANCET, NONE).setAside).toBe(false);
  });

  it("sets aside a picture of another system the same post is filed under", () => {
    const a = asset({ reading: reading(shows("shahed")) });
    const p = placementOf(a, LANCET, SHAHED);
    expect(p).toMatchObject({ setAside: true, by: "reader" });
    expect(p.setAside && p.why).toContain("Shahed");
  });

  it("keeps a picture when only the reader names another system: a say-so is not enough", () => {
    const a = asset({ reading: reading(shows("shahed")) });
    expect(placementOf(a, LANCET, NONE).setAside).toBe(false);
  });

  it("sets it aside when a second reader named the same other system blind", () => {
    const a = asset({
      reading: reading(
        shows("shahed", { reviewed: { at: "x", provider: "p", model: "m", agrees: true } }),
      ),
    });
    expect(placementOf(a, LANCET, NONE)).toMatchObject({ setAside: true, by: "reader" });
  });

  it("keeps a picture whose resemblance a second reader struck", () => {
    const a = asset({
      reading: reading(shows("shahed", { withdrawn: { at: "x", by: "media:review", reason: "" } })),
    });
    expect(placementOf(a, LANCET, SHAHED).setAside).toBe(false);
  });

  it("treats a merged entry's ids as this system", () => {
    const a = asset({ reading: reading(shows("lancet-3")) });
    expect(placementOf(a, new Set(["lancet", "lancet-3"]), new Set(["lancet-3"])).setAside).toBe(
      false,
    );
  });
});

describe("placementOf: the analyst's thumb outranks the reader on this page only", () => {
  const people = reading({ kind: "people" });

  it("a thumb up brings back a picture the reader set aside", () => {
    const a = asset({ reading: people, verdicts: { lancet: { verdict: "fits", at: "t" } } });
    expect(placementOf(a, LANCET, NONE)).toEqual({ setAside: false, by: "analyst" });
  });

  it("a thumb down sets aside a picture the reader kept", () => {
    const a = asset({ verdicts: { lancet: { verdict: "not_this", at: "t" } } });
    expect(placementOf(a, LANCET, NONE)).toMatchObject({ setAside: true, by: "analyst" });
  });

  it("a thumb on another entry's page changes nothing here", () => {
    const a = asset({ verdicts: { shahed: { verdict: "not_this", at: "t" } } });
    expect(placementOf(a, LANCET, NONE).setAside).toBe(false);
  });

  it("the newest thumb in a merge group wins", () => {
    const a = asset({
      verdicts: {
        lancet: { verdict: "fits", at: "2026-12-01T00:00:00Z" },
        "lancet-3": { verdict: "not_this", at: "2026-12-02T00:00:00Z" },
      },
    });
    expect(verdictFor(a, new Set(["lancet", "lancet-3"]))?.verdict).toBe("not_this");
  });
});

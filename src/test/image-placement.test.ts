import { describe, expect, it } from "vitest";
import { filingOf, placementOf, verdictFor, type Filing } from "@/entities/media/placement";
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
/** A post whose headline names this system and that is also filed under `others`. */
const filed = (...others: string[]): Filing => ({
  others: new Set(others),
  only: others.length === 0,
  headline: true,
});
const SHAHED = filed("shahed");
const NONE = filed();
/** A post that only mentions this system among others. */
const MENTION: Filing = { others: new Set(["shahed"]), only: false, headline: false };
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
    expect(placementOf(a, new Set(["lancet", "lancet-3"]), filed("lancet-3")).setAside).toBe(false);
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

describe("placementOf: a picture needs a reason to be on the page", () => {
  it("lists a picture of a post that only mentions the system apart, read or not", () => {
    for (const a of [undefined, asset(), asset({ reading: reading({}) })])
      expect(placementOf(a, LANCET, MENTION)).toMatchObject({ setAside: true, by: "post" });
  });

  it("shows it when the reader names this system, or a thumb says so", () => {
    expect(placementOf(asset({ reading: reading(shows("lancet")) }), LANCET, MENTION)).toEqual({
      setAside: false,
    });
    const thumb = asset({ verdicts: { lancet: { verdict: "fits", at: "t" } } });
    expect(placementOf(thumb, LANCET, MENTION)).toEqual({ setAside: false, by: "analyst" });
  });

  it("does not let a resemblance the second reader struck keep it", () => {
    const a = asset({
      reading: reading(shows("lancet", { withdrawn: { at: "x", by: "media:review", reason: "" } })),
    });
    expect(placementOf(a, LANCET, MENTION)).toMatchObject({ setAside: true, by: "post" });
  });

  it("keeps the reader's own reason when it has one", () => {
    const a = asset({ reading: reading(shows("shahed")) });
    expect(placementOf(a, LANCET, MENTION)).toMatchObject({ setAside: true, by: "reader" });
  });

  it("asks no post about a picture no post here carried", () => {
    expect(placementOf(asset(), LANCET).setAside).toBe(false);
  });
});

describe("filingOf", () => {
  const post = (text: string, ...droneIds: string[]) => ({ text, droneIds });

  it("one post about this system alone is enough, and a merged entry is this system", () => {
    const ids = new Set(["lancet", "lancet-3"]);
    const f = filingOf([post("x", "lancet", "shahed"), post("y", "lancet", "lancet-3")], ids, []);
    expect(f).toEqual({ others: new Set(["shahed"]), only: true, headline: false });
  });

  it("does not count an entry that is retired or gone as another system", () => {
    const f = filingOf([post("x", "lancet", "gone")], LANCET, [], (id) => id !== "gone");
    expect(f).toMatchObject({ others: new Set(), only: true });
  });

  it("reads the first line only, whole words, in either script", () => {
    const named = (text: string, name = "Lancet") =>
      filingOf([post(text, "lancet", "shahed")], LANCET, [name]).headline;
    expect(named("Lancet hits a radar\n\nBody")).toBe(true);
    expect(named("\n Удар «Ланцетом» по РЛС\nBody")).toBe(true);
    expect(named("A radar was hit\n\nIt was a Lancet.")).toBe(false);
    expect(named("Geran-25 seen", "Geran-2")).toBe(false);
    // A feed that puts title and text on one line: only its opening is a headline.
    expect(named(`${"word ".repeat(60)}Lancet`)).toBe(false);
  });
});

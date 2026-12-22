import { describe, expect, it } from "vitest";
import { mentionsName, numeralKey, phoneticKey, trailingNumeral } from "@/entities/drone/name-key";
import { designationRelation } from "@/entities/drone/designation";
import { nameMatchOf, ownNameIndex } from "@/entities/drone/queue-standing";
import { resolveSystemId } from "@/entities/drone/relations";
import { collidesWithCatalog } from "@/shared/infra/ingest/pipeline-triage";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-10-11T00:00:00.000Z",
  updatedAt: "2026-10-11T00:00:00.000Z",
  ...over,
});

const extraction = (over: Partial<Extraction> = {}): Extraction => ({
  aliases: [],
  operators: [],
  specs: [],
  rfBands: [],
  confidence: 0.6,
  rationale: "",
  metadata: { schemaVersion: 2, engine: "combined", analyzedAt: "" },
  ...over,
});

const candidate = (name: string): Candidate => ({
  id: "c1",
  raw: "report",
  source: "A · https://example.com/1",
  createdAt: "2026-12-10T00:00:00.000Z",
  tier: 2,
  extraction: extraction({ name }),
  status: "pending",
});

const ALLOWED: Array<[string, number]> = [
  ["II", 2],
  ["III", 3],
  ["IV", 4],
  ["VI", 6],
  ["VII", 7],
  ["VIII", 8],
  ["IX", 9],
  ["XI", 11],
  ["XII", 12],
  ["XIII", 13],
  ["XIV", 14],
  ["XV", 15],
  ["XVI", 16],
  ["XVII", 17],
  ["XVIII", 18],
  ["XIX", 19],
  ["XX", 20],
];

describe("a trailing Roman numeral is its number", () => {
  it.each(ALLOWED)("%s reads as %i, with a space, a hyphen and Mk", (roman, n) => {
    for (const written of [
      `Geran ${roman}`,
      `Geran-${roman}`,
      `Geran Mk ${roman}`,
      `Geran-Mk-${roman}`,
    ]) {
      expect(trailingNumeral(written)).toEqual({
        stem: expect.stringContaining("Geran"),
        number: n,
      });
      expect(numeralKey(written)).toBe(phoneticKey(`Geran-${n}`));
    }
  });

  it("leaves I, V and X alone as letters", () => {
    for (const bare of ["Katran X", "Katran-X", "Geran I", "Geran V", "Geran-V"]) {
      expect(trailingNumeral(bare)).toBeUndefined();
      expect(numeralKey(bare)).toBe(phoneticKey(bare));
    }
    expect(numeralKey("Katran X")).not.toBe(numeralKey("Katran-10"));
  });

  it("ignores a numeral that is not the last token", () => {
    expect(trailingNumeral("Geran IV Pro")).toBeUndefined();
    expect(trailingNumeral("Geran IV (Shahed)")).toBeUndefined();
    expect(numeralKey("Geran IV Pro")).not.toBe(phoneticKey("Geran-4 Pro"));
  });

  it("ignores a numeral stuck to the name or after a stem shorter than three letters", () => {
    expect(trailingNumeral("GeranIV")).toBeUndefined();
    expect(trailingNumeral("MQ IV")).toBeUndefined();
    expect(trailingNumeral("F-35 II")).toBeUndefined();
    expect(trailingNumeral("IV")).toBeUndefined();
  });

  it("reads upper case only: 'vi' and 'ii' are words and letters in lower case", () => {
    expect(trailingNumeral("geran iv")).toBeUndefined();
    expect(trailingNumeral("Geran vi")).toBeUndefined();
  });

  it("does not change phoneticKey, which the merge gate and the duplicate suggestions read", () => {
    expect(phoneticKey("Geran IV")).not.toBe(phoneticKey("Geran-4"));
  });
});

describe("Geran IV is the catalogue's Geran-4", () => {
  const catalogue = [
    drone("geran", "Geran"),
    drone("geran-2", "Geran-2"),
    drone("geran-4", "Geran-4"),
  ];

  it("the Queue matches it to Geran-4 and not to Geran", () => {
    const index = ownNameIndex(catalogue);
    expect(nameMatchOf(candidate("Geran IV"), index)?.id).toBe("geran-4");
    expect(nameMatchOf(candidate("Geran Mk IV"), index)?.id).toBe("geran-4");
    expect(nameMatchOf(candidate("Geran-II"), index)?.id).toBe("geran-2");
  });

  it("does not match a name with a different number or an unsettled letter", () => {
    const index = ownNameIndex(catalogue);
    expect(nameMatchOf(candidate("Geran III"), index)).toBeUndefined();
    expect(nameMatchOf(candidate("Geran X"), index)).toBeUndefined();
    expect(nameMatchOf(candidate("Geran IV Pro"), index)).toBeUndefined();
  });

  it("the other way round: a candidate 'APKWS-2' is the entry 'APKWS-II'", () => {
    const index = ownNameIndex([drone("apkws-ii", "APKWS-II")]);
    expect(nameMatchOf(candidate("APKWS-2"), index)?.id).toBe("apkws-ii");
  });

  it("does not merge two existing entries: their keys stay apart under phoneticKey", () => {
    expect(phoneticKey("Geran IV")).not.toBe(phoneticKey("Geran-4"));
    // The two spellings as two entries make one numeral key shared, which names no single entry.
    const index = ownNameIndex([drone("a", "Geran IV"), drone("b", "Geran-4")]);
    expect(nameMatchOf(candidate("Geran-4"), index)).toBeUndefined();
  });

  it("intake resolves the detected name to Geran-4, after exact names and aliases", () => {
    expect(resolveSystemId("Geran IV", catalogue)).toBe("geran-4");
    expect(resolveSystemId("Geran-4", catalogue)).toBe("geran-4");
    expect(resolveSystemId("Geran III", catalogue)).toBeUndefined();
    const aliased = [drone("x", "Other", { aliases: ["Geran IV"] }), ...catalogue];
    expect(resolveSystemId("Geran IV", aliased)).toBe("x");
  });

  it("intake sees the name as already a catalogue name", () => {
    const e = extraction({ name: "Geran IV" });
    expect(collidesWithCatalog(e, catalogue)).toBe(true);
    // (Without a bare "Geran" entry: phoneticKey folds "III" into the base name, as it always did.)
    const numbered = [drone("geran-4", "Geran-4")];
    expect(collidesWithCatalog(extraction({ name: "Geran III" }), numbered)).toBe(false);
    expect(collidesWithCatalog(extraction({ name: "Geran X" }), numbered)).toBe(false);
  });

  it("the designation parser is untouched: it still reads no number in 'Geran IV'", () => {
    expect(designationRelation("Geran IV", "Geran-4")).toBe("unrelated");
  });
});

describe("the strokes of a Roman numeral are its number", () => {
  it.each([
    ["The Wing Loong III's wingspan is 24 meters.", "Wing Loong II"],
    ["The Wing Loong I is smaller.", "Wing Loong II"],
    ["The SM-3 IA was retired.", "SM-3 IIA"],
    ["Розмах крил Wing Loong III — 24 метри.", "Wing Loong II"],
    ["Размах крыльев Wing Loong III — 24 метра.", "Wing Loong II"],
  ])("%s does not name %s", (text, name) => {
    expect(mentionsName(text, name)).toBe(false);
  });

  it.each([
    ["The Wing Loong II carries 480 kg.", "Wing Loong II"],
    ["Wing Loong-II несе 480 кг.", "Wing Loong II"],
    ["An SM-3 IIA was launched.", "SM-3 IIA"],
    ["The Lyutyy drone", "Lyuty"],
  ])("%s names %s", (text, name) => {
    expect(mentionsName(text, name)).toBe(true);
  });
});

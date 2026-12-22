import { describe, expect, it } from "vitest";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { identityCheck } from "@/entities/drone/verification-identity";
import { ordinaryNames } from "@/entities/drone/verification-ordinary";

const AT = "2026-12-22T00:00:00.000Z";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "US",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
  ...over,
});

const claim = (evidence: string): SpecClaim => ({
  id: "c",
  value: 40,
  source: "a",
  date: "2026-12-01T00:00:00.000Z",
  evidence,
  sourceId: "p",
  normalized: { raw: "40 km", canonicalValue: 40, canonicalUnit: "km", confidence: 1 },
});

const kaux = drone("kaux", "KAUX");
const catalog = [
  kaux,
  drone("power", "POWER"),
  drone("odin", "ODIN"),
  drone("kalibr", "Kalibr"),
  drone("shahed", "Shahed-131", { aliases: ["Shahed", "Шахед"] }),
  drone("lancet", "ZALA Lancet", { cyrillic: "Ланцет" }),
];
const ruleOf = (text: string, d: Drone = kaux, quote = text) =>
  identityCheck(d, claim(quote), text, catalog, AT).rule;

describe("a catalogue name the post only uses as a word", () => {
  it.each([
    "The KAUX runs on electric power and has a range of 40 km.",
    "KAUX має дальність 40 км, один оператор керує двома апаратами.",
    "KAUX имеет пулемёт калибра 7,62 мм и дальность 40 км.",
  ])("is not a second system: %s", (text) => {
    expect(ruleOf(text)).toBe("identity.direct");
  });

  it.each([
    // The same word as a name: in capitals, capitalised, or in quotes.
    "The KAUX works with POWER and has a range of 40 km.",
    "The KAUX, like Odin, has a range of 40 km.",
    "KAUX має дальність 40 км, як і «Калібр».",
    "KAUX имеет дальность 40 км, как и Калибр.",
    // Written small, but the catalogue holds the name in this script: writers do that.
    "KAUX збиває шахеди на відстані 40 км.",
    "KAUX сбивает ланцеты на дальности 40 км.",
    // Small letters in quotes are a name.
    "KAUX збиває «калібри» на відстані 40 км.",
  ])("is still a second system when it is used as a name: %s", (text) => {
    expect(ruleOf(text)).toBe("identity.both_named");
  });

  it("counts as a name in the whole post once it is written as one anywhere", () => {
    const text = "Lockheed showed POWER. The KAUX runs on electric power and has a range of 40 km.";
    expect(ordinaryNames(text, catalog).other.has("POWER")).toBe(false);
    expect(ruleOf(text, kaux, "The KAUX runs on electric power and has a range of 40 km.")).toBe(
      "identity.both_named",
    );
  });

  it("does not name the claim's own system either", () => {
    const text = "It uses solar power and has a range of 40 km.";
    expect(ruleOf(text, catalog[1]!)).toBe("identity.no_name");
  });

  it("nor when the catalogue holds the word in this script", () => {
    const reis = drone("reis", "Tupolev Tu-143", { aliases: ["Рейс"] });
    const read = (text: string) => identityCheck(reis, claim(text), text, [kaux, reis], AT).verdict;
    expect(read("Комплекс може перевозити вантаж за один рейс на 40 км.")).toBe("uncertain");
    expect(read("Комплекс перевозит груз за один рейс на 40 км.")).toBe("uncertain");
    expect(read("«Рейс» має дальність 40 км.")).toBe("pass");
  });

  it("never takes a name with a digit or two words for a word", () => {
    const names = [drone("a", "Rogue 1"), drone("b", "Dark Eagle")];
    const found = ordinaryNames("the rogue 1 and the dark eagle flew", names);
    expect([found.other.size, found.own.size]).toEqual([0, 0]);
  });
});

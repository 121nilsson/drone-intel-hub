import { describe, expect, it } from "vitest";
import { inflectedNumbered, mentionsName } from "@/entities/drone/name-key";
import { verifyClaim } from "@/entities/drone/verification";
import type { Drone } from "@/entities/drone/types";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { extractFacts } from "@/shared/infra/heuristics/facts";
import { resolveSystems } from "@/shared/infra/heuristics/names";

const read = (raw: string) =>
  extractFacts(raw).specs.map((s) => `${s.key}=${s.value}${s.unit ?? ""}`);

describe("a numbered name in another case", () => {
  it.each([
    ["Базовая версия «Герани-5» оснащается", "Geran-5"],
    ["уламки «Гераней-5»", "Geran-5"],
    ["двигатель Шахеда-136", "Shahed-136"],
    ["испытания «Герани-5К»", "Geran-5K"],
    ["дальність польоту «Молнії-13»", "Molniya-13"],
    ["дальність «Пташки-17 Starlink» сягає", "Пташка-17 Starlink"],
  ])("%s names %s", (text, name) => expect(mentionsName(text, name)).toBe(true));

  it.each([
    ["another variant", "испытания «Герани-5К»", "Geran-5"],
    ["another number", "двигатель Шахеда-131", "Shahed-136"],
    ["a longer number", "двигатель Шахеда-1360", "Shahed-136"],
    ["a date", "сбили «Герани» 5 ноября", "Geran-5"],
    ["a date without quotes", "Герани 5 ноября", "Geran-5"],
    ["a word that only starts alike", "Геранька-5", "Geran-5"],
    ["a longer number after a hyphen", "Герани-5-6", "Geran-5"],
    ["a letter after a hyphen", "Герани-5-К", "Geran-5"],
    ["a letter after a space", "Герани-5 К", "Geran-5"],
    ["a decimal", "Герани-5.1", "Geran-5"],
    ["the family alone", "сбили три Герани", "Geran-5"],
  ])("not %s", (_, text, name) => expect(mentionsName(text, name)).toBe(false));

  it("gives the form as the text writes it", () => {
    expect(inflectedNumbered("версия «Герани-5» и Шахеда-136", "Geran-5")).toEqual(["Герани-5"]);
  });
});

const system = (id: string, name: string, aliases: string[] = []) =>
  ({
    id,
    name,
    aliases,
    domain: "Air",
    origin: "RU",
    operators: [],
    specs: [],
  }) as unknown as Drone;

describe("the identity check on a numbered name in another case", () => {
  const verdict = (text: string, held: Drone, ...others: Drone[]) => {
    const claim = {
      id: "c",
      value: 40,
      source: "a",
      sourceId: "p1",
      date: "2026-12-12T12:00:00.000Z",
      evidence: text,
      normalized: { raw: "40 km", canonicalValue: 40, canonicalUnit: "km", confidence: 1 },
    };
    const spec = {
      key: "range_max",
      label: "Range",
      unit: "km",
      semantic: "range.max",
      claims: [claim],
    };
    const drone = { ...held, specs: [spec] } as unknown as Drone;
    return verifyClaim({
      drone,
      spec: drone.specs[0]!,
      claim: drone.specs[0]!.claims[0]!,
      text,
      catalog: [drone, ...others],
      at: "2026-12-12T12:00:00.000Z",
    })?.state;
  };
  const geran = system("g", "Geran", ["Герань"]);
  const geran5 = system("g5", "Geran-5", ["Герань-5"]);
  const geran5k = system("g5k", "Geran-5K", ["Герань-5К"]);
  const ptashka = system("p", "Пташка-17");
  const starlink = system("ps", "Пташка-17 Starlink");

  it("reads the sentence as about that system, not its family", () => {
    expect(verdict("Дальность Герани-5 40 км.", geran5, geran, geran5k)).toBe("verified");
    expect(verdict("Дальность Герани-5К 40 км.", geran5k, geran, geran5)).toBe("verified");
  });

  it.each([
    ["the variant", "Дальность Герани-5К 40 км.", geran5, [geran, geran5k]],
    ["the variant and this one", "Дальность Герани-5К больше Герани-5: 40 км.", geran5k, [geran5]],
    ["the family beside it", "Дальность Герани-5 и Герани 40 км.", geran5, [geran]],
    [
      "a shorter name",
      "Пташка-17 Starlink и Пташка-17 имеют дальность 40 км.",
      starlink,
      [ptashka],
    ],
    ["it inflected", "У Пташки-17 Starlink и Пташки-17 дальность 40 км.", starlink, [ptashka]],
    [
      "it first",
      "Дальность Пташки-17, в отличие от Пташки-17 Starlink, 40 км.",
      starlink,
      [ptashka],
    ],
  ])("does not verify a sentence that names %s", (_, text, held, others) =>
    expect(verdict(text, held, ...others)).not.toBe("verified"),
  );

  it.each([
    ["Дальность Герани-5 К 40 км."],
    ["Дальность Герани-5 «К» 40 км."],
    ["Дальность Герани-5 М 40 км."],
    ["Дальность Герани-5–6 40 км."],
    ["Дальность Герани-5/6 40 км."],
  ])("does not verify a longer designation: %s", (text) =>
    expect(verdict(text, geran5, geran, geran5k)).not.toBe("verified"),
  );

  it("does not verify a longer name the catalogue lacks", () => {
    expect(verdict("Дальность Пташки-17 Starlink 40 км.", ptashka)).not.toBe("verified");
    expect(verdict("Дальность Герани-5 в Одессе 40 км.", geran5, geran)).toBe("verified");
  });

  it.each(["Герань-5 Сикер", "Герани-5 Сикер", "Герани-5К Сикер"])(
    "keeps «%s» as a name of its own",
    (name) => {
      const found = resolveSystems(`Испытания «${name}» прошли`, [geran5]);
      expect(found.map((s) => s.name)).toContain(name);
    },
  );

  it("does not propose the inflected form as a new system", () => {
    const names = resolveSystems("испытания «Герани-5» прошли", [geran5]).map((s) => s.name);
    expect(names).toEqual(["Geran-5"]);
    const other = resolveSystems("испытания «Герани-5К» прошли", [geran5]).map((s) => s.name);
    expect(other).toContain("Герани-5К");
  });
});

describe("Russian and Ukrainian units and case forms", () => {
  it.each([
    ["длина 7,3 метра", "length=7.3m"],
    ["завдовжки, довжиною 5,4 метра", "length=5.4m"],
    ["полезная нагрузка 200 килограммов", "payload=200kg"],
    ["вантажопідйомність 8 тонн", "payload=8t"],
    ["діаметр корпусу 180 мм", "diameter=180mm"],
    ["з дальністю до 50 км", "range=50km"],
    ["несёт боевую часть массой около 90 кг", "warhead=90kg"],
    ["оснащений бойовою частиною масою до 12 кг", "warhead=12kg"],
    ["Висота польоту близько 50 метрів", "altitude=50m"],
    ["service ceiling of 7,600 metres", "altitude=7600m"],
  ])("%s", (raw, figure) => expect(read(raw)).toEqual([figure]));

  it("reads each figure of a list behind its own cue", () => {
    expect(read("зі стартовою масою до 268 кг та бойовою частиною масою до 130 кг").sort()).toEqual(
      ["warhead=130kg", "weight_launch=268kg"],
    );
    expect(read("3.5 m long and 0.8 m wide").sort()).toEqual(["length=3.5m", "width=0.8m"]);
  });

  it.each([
    ["a change of the figure", "маса бойової частини зменшилася лише на 15 кг"],
    ["a gun's calibre", "пушка калибра 30 мм"],
    ["a calibre before an adjective", "120 mm high-explosive shells"],
    ["an adjective in the middle of a word", "Rheinmetall said the 35 mm gun"],
    ["an ambiguous English ton", "a payload of 5 tons"],
  ])("does not read %s", (_, raw) => expect(read(raw)).toEqual([]));

  it.each([
    ["маса без корисного навантаження 200 кг", ["weight_empty=200kg"]],
    ["MTOW including payload 25 kg", ["weight_mtow=25kg"]],
    ["Стартовая масса с боевой частью 200 кг", ["weight_launch=200kg"]],
    [
      "Totallängd 3,5 m, totalhöjd 1,2 m, skrovbredd 2 m",
      ["height=1.2m", "length=3.5m", "width=2m"],
    ],
    ["Висота літака 5,2 м", ["height=5.2m"]],
    ["The flying wing has a height of 1.2 m", ["height=1.2m"]],
    ["Перехватчик «Ёлка»: потолок 3 км, дальность 10 км", ["altitude=3km", "range=10km"]],
    ["Дрон для поражения техники: высота полета до 5 км", ["altitude=5km"]],
    ["Разведчик обнаруживает цели и имеет потолок 5 км", ["altitude=5km"]],
    ["a 20 kg HE and frag warhead", ["warhead=20kg"]],
    ["long: 5 m; wide: 2 m; high: 1 m", ["height=1m", "length=5m", "width=2m"]],
    ["The drone is lightweight with a payload of 5 kg", ["payload=5kg"]],
    ["Дрон сбивает «Шахеды» и имеет потолок 5 км", ["altitude=5km"]],
    ["Designed to intercept Shahed drones, it has a service ceiling of 5 km", ["altitude=5km"]],
    ["2 м в длину и 1 м в ширину", ["length=2m", "width=1m"]],
  ])("reads the system's own figure in %s", (raw, figures) =>
    expect(read(raw).sort()).toEqual(figures),
  );

  it.each([
    ["a focal length", "thermal camera with a focal length of 75 mm"],
    ["a wavelength", "Длина волны 3 см, radar wavelength of 3 cm"],
    ["a barrel", "barrel length 650 mm, длина ствола 650 мм"],
    ["a propeller", "propeller diameter 380 mm"],
    ["a hole", "отверстие диаметром 2,5 метра"],
    ["letters inside a word", "Swedish media 12 m"],
    ["a target's range", "перехоплювати навіть балістичні ракети з дальністю польоту до 1500 км"],
  ])("does not read %s", (_, raw) => expect(read(raw)).toEqual([]));

  // Never the system's own range or ceiling: what a strike reaches has keys of its own.
  it.each([
    ["поражать цели на дальности 50 км и высоте 5 км", ["target_altitude_max=5km"]],
    [
      "способен поражать цели на дальности 50 км и высоте 5 км",
      ["engagement_range=50km", "target_altitude_max=5km"],
    ],
    ["уражає цілі висотою до 35 км", ["target_altitude_max=35km"]],
    ["Ракета поражает цели, потолок 3500 м", ["target_altitude_max=3500m"]],
    [
      "The SAM can destroy drones up to a maximum altitude of 3,500 m",
      ["target_altitude_max=3500m"],
    ],
    ["The SAM can hit targets up to a maximum altitude of 3,500 m", ["target_altitude_max=3500m"]],
    [
      "уражає балістичні цілі на дальності до 150 км, висотою до 35 км",
      ["engagement_range=150km", "target_altitude_max=35km"],
    ],
    [
      "ракети із дальністю ураження до 70 кілометрів та висотою до 35 кілометрів",
      ["engagement_range=70km", "target_altitude_max=35km"],
    ],
  ])("files what a strike reaches under the target's keys: %s", (raw, figures) =>
    expect(read(raw).sort()).toEqual(figures),
  );

  it("keeps the warhead's weight out of the launch weight", () => {
    expect(read("Вес боевой части — до 105 кг")).toEqual(["warhead=105kg"]);
  });
});

describe("origin", () => {
  const origin = async (raw: string) => (await new HeuristicExtractor(1).extract(raw, [])).origin;
  it("needs a word for the country, not letters inside another word", async () => {
    expect(await origin("Это просто новый дрон, рост производства")).toBeUndefined();
    expect(await origin("Дрон нашли в укрытии")).toBeUndefined();
    expect(await origin("российский дрон")).toBe("RU");
    expect(await origin("созданный Россией дрон")).toBe("RU");
    expect(await origin("Рособоронэкспорт")).toBe("RU");
    expect(await origin("Дрон из России атаковал украинский завод")).toBe("RU");
    expect(await origin("дрон рост")).toBeUndefined();
    expect(await origin("російський дрон")).toBe("RU");
    expect(await origin("український дрон")).toBe("UA");
    expect(await origin("украинский дрон")).toBe("UA");
  });
});

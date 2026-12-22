import { describe, expect, it } from "vitest";
import { placeOf } from "@/entities/incident/place-lookup";
import { placeKey } from "@/entities/incident/place-name";
import { gazetteer } from "@/shared/infra/incidents/gazetteer.server";

/** Known answers: the wordings are shaped like real reports, the places are looked up by hand. */
const at = (text: string | undefined, country?: string) => {
  const r = placeOf(text, country, gazetteer());
  return r.place ? `${r.place.name} [${r.place.precision}]` : r.unplaced;
};

describe("a place's key", () => {
  it.each([
    ["Київ", "Києва"],
    ["Харків", "Харкова"],
    ["Запорожье", "Запорожью"],
    ["Макеевка", "Макеевке"],
    ["Курск", "Курском"],
    ["Donets'k", "Donetsk"],
  ])("%s and %s are one name", (a, b) => {
    expect(placeKey(a)).toBe(placeKey(b));
  });
});

/** Wordings an independent review found placed wrongly on 2026-12-22, with where they are. */
describe("wordings that were once placed wrongly", () => {
  it.each([
    ["порту Черноморск Одесской области", "UA", "Chornomorsk [town]"],
    ["Black Sea port of Novorossiysk", "RU", "Novorossiysk [town]"],
    ["Черном море северо-восточнее Одессы", "UA", "Odesa [near]"],
    ["Приазовский район", "UA", "unknown"],
    ["Покровское направление", "UA", "Pokrovsk [near]"],
    ["на Покровском направлении", "RU", "Pokrovsk [near]"],
    ["Курском направлении", "RU", "Kursk [near]"],
    ["Сумском направлении", "RU", "Sumy [near]"],
    ["Константиновском направлении", "RU", "Kostiantynivka sector [near]"],
    ["Республики Крым", "RU", "Crimea [region]"],
    ["Чечня", "RU", "Chechen Republic [region]"],
    ["Мордовия", "RU", "Republic of Mordovia [region]"],
    ["Шевченковский район Харькова", "UA", "Kharkiv [town]"],
    ["Shevchenkivskyi district", "UA", "ambiguous"],
    ["Ростове", "RU", "Rostov-on-Don [town]"],
    ["Рязанский НПЗ", "RU", "Ryazan [town]"],
    ["Севастопольская бухта", "RU", "Sevastopol [town]"],
    ["port of Pivdennyi", "UA", "Pivdennyi port [facility]"],
    ["Курская АЭС", "RU", "Kursk Nuclear Power Plant [facility]"],
    ["Кировское аэродром", "RU", "Kirovske airfield [facility]"],
    ["левый берег Днепра", "UA", "unknown"],
    ["over the Dnipro river", "UA", "unknown"],
    ["Волга", "RU", "unknown"],
    ["Kyiv region", "UA", "Kyiv [region]"],
    ["Київщина", "UA", "Kyiv [region]"],
    ["Moscow region", "RU", "Moscow [region]"],
    ["a village, Mykolaiv rural community, Sumy region", "UA", "Sumy [region]"],
  ])("%s (%s) -> %s", (text, country, want) => {
    expect(at(text, country)).toBe(want);
  });

  it("the regions around Kyiv and Moscow are not the cities", () => {
    expect(placeOf("Kyiv region", "UA", gazetteer()).place?.id).toBe("r:UA.13");
    expect(placeOf("Moscow region", "RU", gazetteer()).place?.id).toBe("r:RU.47");
  });
});

describe("placeOf", () => {
  it.each([
    ["Kyiv", "UA", "Kyiv [town]"],
    ["Київ", undefined, "Kyiv [town]"],
    ["Kharkiv", "UA", "Kharkiv [town]"],
    ["Zaporizhzhia", "UA", "Zaporizhzhia [town]"],
    ["над Запоріжжям", "UA", "Zaporizhzhia [town]"],
    ["в Макеевке", undefined, "Makiyivka [town]"],
    ["Bandar Abbas, Iran", "IR", "Bandar Abbas [town]"],
    ["Оболонский район, Киев", "UA", "Kyiv [town]"],
    // Ukrainian locatives, whose last consonant changes; Vinnytsia's does not.
    ["Таганрозі Ростовської області Росії", undefined, "Taganrog [town]"],
    ["в Авдіївці", "UA", "Avdiyivka [town]"],
    ["у Вінниці", "UA", "Vinnytsia [town]"],
    ["нефтеперерабатывающий комплекс в Уфе", "RU", "Ufa [town]"],
    ["a center and underground shelter in Kherson", "UA", "Kherson [town]"],
  ])("a town: %s (%s)", (text, country, want) => {
    expect(at(text, country)).toBe(want);
  });

  it.each([
    ["near Kuroshany in the Zaporizhzhia region", "UA", "Kuroshany [near]"],
    ["поблизу Роботиного", "UA", "Robotyne [near]"],
    ["Huliaipole sector", "UA", "Hulyaypole [near]"],
    ["сумское направление", "UA", "Sumy [near]"],
    ["Краснолиманское направление", undefined, "Lyman sector [near]"],
  ])("beside a town is not in it: %s", (text, country, want) => {
    expect(at(text, country)).toBe(want);
  });

  it.each([
    ["Kharkiv region", "UA", "Kharkiv [region]"],
    ["Брянская область", "RU", "Bryansk [region]"],
    ["Днепропетровщину", "UA", "Dnipropetrovsk [region]"],
    ["Smolensk region", "RU", "Smolensk [region]"],
    ["Bryansk Oblast", "RU", "Bryansk [region]"],
    ["РЛС в Смоленской обл.", "RU", "Smolensk [region]"],
    // Several villages of the name, or none: the region is what is known.
    ["Веселое в Днепропетровской области", "UA", "Dnipropetrovsk [region]"],
    ["Nowhereville, Kharkiv region", "UA", "Kharkiv [region]"],
  ])("a region is an area, not its capital: %s", (text, country, want) => {
    expect(at(text, country)).toBe(want);
  });

  it.each(["UA", "RU", undefined])(
    "Crimea is Ukraine's, whatever country is stated (%s)",
    (country) => {
      expect(placeOf("occupied Crimea", country, gazetteer()).place?.country).toBe("UA");
      expect(placeOf("Kerch bridge", country, gazetteer()).place?.id).toBe("k:crimean-bridge");
    },
  );

  it("an occupied town filed under Russia is found", () => {
    expect(at("Luhansk", "RU")).toBe("Luhansk [town]");
    expect(at("в Макеевке", "RU")).toBe("Makiyivka [town]");
    // Rostov region has a Donetsk of its own, twenty times smaller.
    expect(at("Donetsk", "RU")).toBe("Donetsk [town]");
  });

  it.each([
    [undefined, undefined, "no_place"],
    [undefined, "UA", "country_only"],
    ["Ukraine", "UA", "country_only"],
    ["Oryol, Millerovo and Primorsko-Akhtarsk in Russia", undefined, "several_places"],
    // A dozen villages; a former name of Donetsk too, which must not win.
    ["Oleksandrivka sector", "UA", "ambiguous"],
    ["USS Tripoli", undefined, "unknown"],
    ["грузовой паром Mira", undefined, "unknown"],
    // Every larger city has one.
    ["medical facility in the city’s Shevchenkivskyi district", "UA", "ambiguous"],
    ["a warehouse", "UA", "unknown"],
  ])("not placed: %s (%s) -> %s", (text, country, want) => {
    expect(at(text, country)).toBe(want);
  });

  it("the stated country holds a name to it", () => {
    expect(placeOf("Moscow", "RU", gazetteer()).place?.country).toBe("RU");
    expect(placeOf("Odesa", "US", gazetteer()).place?.country ?? "US").toBe("US");
  });

  it("open water is an area with no country", () => {
    const { place } = placeOf("Sea of Azov", "RU", gazetteer());
    expect(place).toMatchObject({ country: "", precision: "region" });
    expect(place!.radiusKm).toBeGreaterThan(0);
  });
});

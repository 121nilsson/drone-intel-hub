import { describe, expect, it } from "vitest";
import {
  DRONE_HINT,
  buildCatalogPattern,
  gateVerdict,
} from "@/shared/infra/ingest/ingest-relevance";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { Drone } from "@/entities/drone/types";

const { cyrillic: _, ...base } = SEED_DRONES[0]!;
const system = (name: string, more: Partial<Drone> = {}): Drone => ({
  ...base,
  id: name,
  name,
  aliases: [],
  ...more,
});
const gate = (drones: Drone[]) => {
  const names = buildCatalogPattern(drones);
  return (text: string) => gateVerdict(text, names).relevant;
};

describe("the relevance gate's own words", () => {
  it("does not take a short word for part of a longer one", () => {
    for (const t of [
      "A new budget was passed after a few hours",
      "The crew had a view of the harbour",
      "Курская область. Жителям выплатят компенсации",
      "В амбулатории открылся приём",
      "An ambulatory care centre reopened",
      "Переговоры в Тегеране продолжились",
    ])
      expect(DRONE_HINT.test(t), t).toBe(false);
  });

  it("keeps the short words where they stand alone", () => {
    for (const t of [
      "Two EW systems were hit",
      "Сбит вражеский БЛА.",
      "Мобильный комплекс «Булат»",
      "a mobile counter-UAS system",
      "Two sUAS and other UASs were shown",
      "Засоби РЕБ не допомогли",
      "Украинский БЭК атаковал порт",
      "НРК доставил груз",
    ])
      expect(DRONE_HINT.test(t), t).toBe(true);
  });

  it("knows unmanned systems and air defence by their other words", () => {
    for (const t of [
      "Сочи.. защита от беспилотников",
      "Безпілотники атакували завод",
      "Очередной сухогруз получил попадание Герани",
      "Безекіпажний катер",
      "a remotely operated vehicle",
      "Rheinmetall tests uncrewed supply vehicles",
      "the first autonomous surface vessel",
      "Ukraine destroyed an air-defense launcher",
      "Работает ПВО",
    ])
      expect(DRONE_HINT.test(t), t).toBe(true);
  });
});

describe("the catalogue's names in the relevance gate", () => {
  it("finds a name as a whole word, not inside another", () => {
    const relevant = gate([system("Tor"), system("San"), system("Гром")]);
    expect(relevant("The history of a thousand directors")).toBe(false);
    expect(relevant("Громадяни отримали виплати")).toBe(false);
    expect(relevant("A Tor launcher burned")).toBe(true);
    expect(relevant("Удар Громом по складу")).toBe(true);
  });

  it("wants the capital of a name that is one Latin word", () => {
    const relevant = gate([system("POWER"), system("Patriot")]);
    expect(relevant("Power outages hit the city, and power was cut")).toBe(false);
    expect(relevant("the POWER system")).toBe(true);
    expect(relevant("Two Patriots and one PATRIOT battery")).toBe(true);
  });

  it("finds a name in capitals or camel case written with one capital", () => {
    const relevant = gate([system("HIMARS"), system("SkyRanger")]);
    expect(relevant("Himars hit the depot")).toBe(true);
    expect(relevant("A Skyranger turret")).toBe(true);
  });

  it("finds a name the catalogue has only in Cyrillic when English writes it", () => {
    const relevant = gate([system("Тритон"), system("Аргумент")]);
    expect(relevant("The eight-wheeled Triton can travel 60 km")).toBe(true);
    expect(relevant("That argument failed")).toBe(false);
  });

  it("finds a numbered name in either script and with its number attached, never another number", () => {
    const relevant = gate([system("Su-30SM2"), system("SMArt"), system("S-30")]);
    expect(relevant("Рідкісні Су-30СМ2 можуть запускати ракети")).toBe(true);
    expect(relevant("a contract for SMArt155 ammunition")).toBe(true);
    expect(relevant("S-300 launchers")).toBe(false);
  });

  it("takes either half of an entry that joins two names", () => {
    const relevant = gate([system("SCALP EG/Storm Shadow")]);
    expect(relevant("Britain will send more Storm Shadow missiles")).toBe(true);
  });

  it("reads aliases and the cyrillic spelling, and escapes what is special in a pattern", () => {
    const relevant = gate([system("Zarya", { cyrillic: "Заря", aliases: ["K.9 (mod)"] })]);
    expect(relevant("Комплекс «Заря» показали на выставке")).toBe(true);
    expect(relevant("the K.9 (mod) was shown")).toBe(true);
    expect(relevant("the Kx9 mod was shown")).toBe(false);
  });

  it("has nothing to match for an empty catalogue", () => {
    expect(buildCatalogPattern([])).toBeNull();
  });
});

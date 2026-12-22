import { describe, expect, it } from "vitest";
import { extractFacts } from "@/shared/infra/heuristics/facts";
import { figuresOf } from "@/shared/infra/heuristics/figures";

/** How a figure is written (figures.ts), whose it is (measureCue) and what a verb says (frames.ts). */
const figures = (raw: string) => figuresOf(raw).map((f) => `${f.value}${f.unit}`);
const read = (raw: string) =>
  extractFacts(raw)
    .specs.filter((s) => typeof s.value === "number")
    .map((s) => `${s.key}=${s.value}${s.unit ?? ""}`)
    .sort();

describe("the figures of a text", () => {
  it.each([
    ["a 50-kg load", ["50kg"]],
    ["up to seven hours", ["7h"]],
    ["до трьох годин", ["3h"]],
    ["до трёх часов", ["3h"]],
    ["40–60 km", ["60km"]],
    ["від 20 до 30 хвилин", ["30min"]],
    ["from 195 to 260 km", ["260km"]],
    ["between 12 and 43 miles", ["43mi"]],
    ["600+ nautical miles", ["600nmi"]],
    ["Mach 5", ["5Mach"]],
    ["300 и 700 км", ["300km", "700km"]],
    ["10–11 тисяч метрів", ["11000m"]],
    ["600 km/h (373 mph)", ["600km/h"]],
    ["55 вузлів, або 102 км/год", ["55kn"]],
    ["1 700 km", ["1700km"]],
    ["speed 90 km/h", ["90km/h"]],
  ])("%s", (raw, expected) => expect(figures(raw)).toEqual(expected));

  it.each([
    ["money", "awarded $75M to Long Wall, €50 m"],
    ["a name's number", "the F-16 m"],
    ["a rate", "burns 20 kg/h"],
    ["an area", "covers 40 km² and 30 km2"],
    ["a number word inside a word", "someone hours"],
  ])("not %s", (_, raw) => expect(figures(raw)).toEqual([]));

  it("keeps two different figures apart", () => {
    expect(figures("60 km (range at 20 kg)")).toEqual(["60km", "20kg"]);
    expect(figures("in 2025 and 300 km away")).toEqual(["300km"]);
  });
});

describe("whose figure it is", () => {
  it.each([
    ["a 750 km range", ["range=750km"]],
    ["180 км дальности", ["range=180km"]],
    ["60 minutes endurance", ["endurance=60min"]],
    ["a 200-pound payload", ["payload=200lb"]],
    ["until 1.47 m (58 inches) long", ["length=1.47m"]],
    ["40 km engagement range", ["engagement_range=40km"]],
    ["дальність зв'язку до 200 км", ["link_range=200km"]],
    ["радіус дії до 8 км", ["combat_radius=8km"]],
    ["carries a 450 kg warhead", ["warhead=450kg"]],
    ["a 2.5 m wingspan and a 3 m length", ["length=3m", "wingspan=2.5m"]],
    ["вантаж вагою до 150 кг", []],
    ["перевозить вантаж вагою до 150 кг", ["payload=150kg"]],
    ["дрон масою 15 кг", ["weight=15kg"]],
    ["Продолжительность полета T-16 — более 4 часов", ["endurance=4h"]],
    ["speed is limited to 90 km/h", []],
    ["with a speed of 90 km/h", ["speed=90km/h"]],
    ["within 20 km range of the front", []],
  ])("%s", (raw, expected) => expect(read(raw)).toEqual(expected));
});

describe("what a system can do", () => {
  it.each([
    ["It can hit targets up to 1,500 km away", ["range=1500km"]],
    ["It can engage air targets at distances of up to 40 km", ["engagement_range=40km"]],
    ["It can engage ground targets at distances of up to 40 km", ["range=40km"]],
    ["The radar can detect drones at up to 15 km", ["detection_range=15km"]],
    ["It can carry up to 200 kg over a distance of 40 km", ["payload=200kg", "range=40km"]],
    ["It can stay airborne for up to 30 hours", ["endurance=30h"]],
    ["може перевозити до 200 кг", ["payload=200kg"]],
    ["може летіти на відстань до 900 км", ["range=900km"]],
    ["способен находиться в воздухе до 6 часов", ["endurance=6h"]],
  ])("%s", (raw, expected) => expect(read(raw)).toEqual(expected));

  it.each([
    ["a place", "It can hit targets up to 20 km from Lviv"],
    ["an event", "The drone flew 300 km and carried 20 kg"],
    ["a change", "It can carry another 2,000 pounds"],
    ["the target's own range", "здатні перехоплювати ракети з дальністю польоту до 1500 км"],
    ["recognition", "can detect and identify them at up to 100 m"],
  ])("not %s", (_, raw) => expect(read(raw)).toEqual([]));
});

describe("counts, prices and guidance", () => {
  const spec = (raw: string, key: string) =>
    extractFacts(raw).specs.find((s) => s.key === key)?.value;

  it("counts missiles only when the sentence puts them on the system", () => {
    expect(spec("It is armed with 4 missiles", "missiles")).toBe(4);
    expect(spec("Комплекс оснащений 12 ракетами", "missiles")).toBe(12);
    expect(spec("Germany agreed to deliver 400 missiles", "missiles")).toBeUndefined();
    expect(spec("It carries SPEAR 3 missiles", "missiles")).toBeUndefined();
  });

  it("reads the price a price word is about", () => {
    expect(spec("The round costs about $4 million", "unit_cost")).toBe(4_000_000);
    expect(spec("It comes in at around $3 million per missile", "unit_cost")).toBe(3_000_000);
    expect(spec("$75M went to Long Wall for low-cost interceptors", "unit_cost")).toBeUndefined();
    expect(spec("An outage takes $1 billion per day", "unit_cost")).toBeUndefined();
  });

  it("does not take GPS as guidance when it is missing or measured", () => {
    expect(spec("It navigates by GPS", "guidance")).toBe("GPS");
    expect(spec("It works when GPS is jammed", "guidance")).toBeUndefined();
    expect(spec("It does not depend on GPS", "guidance")).toBeUndefined();
    expect(spec("Hezbollah uses fibre-optic-guided drones", "guidance")).toBeUndefined();
    expect(spec("The drone has fibre-optic guidance", "guidance")).toBe("fiber optic");
  });
});

describe("a figure next to the system's own", () => {
  it.each([
    // A slash ends an item of a spec line; only "per" something makes a rate of it.
    ["Range: 40 km / Speed: 100 km/h", ["range=40km", "speed=100km/h"]],
    ["Дальність 40 км / швидкість 100 км/год", ["range=40km", "speed=100km/h"]],
    ["Дальность 40 км / скорость 100 км/ч", ["range=40km", "speed=100km/h"]],
    // The wind's, a shell's and the target's speed.
    ["It can operate in wind speeds of up to 12 m/s.", []],
    ["The gun has a muzzle velocity of 1,030 m/s.", []],
    ["Начальная скорость снаряда 1030 м/с.", []],
    ["The interceptor can catch Shahed drones flying at up to 200 km/h.", []],
    ["The interceptor flies at up to 200 km/h.", ["max_speed=200km/h"]],
    // A part's weight is not the system's.
    ["The engine weighs 12 kg.", []],
    ["Двигун важить 12 кг.", []],
    ["Двигатель весит 12 кг.", []],
    ["The drone weighs 12 kg.", ["weight_launch=12kg"]],
    // A size word that is half of another word.
    ["a 16-metre high-speed vessel", []],
    ["The vessel is 16 metres long.", ["length=16m"]],
    ["Максимальна робоча висота становить 300 метрів.", ["altitude=300m"]],
    ["Максимальная рабочая высота составляет 300 метров.", ["altitude=300m"]],
    // What strikes at a distance does not only see at it.
    ["обнаружение и уничтожение техники на расстоянии более 100 км", ["engagement_range=100km"]],
    ["виявлення та знищення техніки на відстані понад 100 км", ["engagement_range=100km"]],
    ["обнаружение техники на расстоянии более 100 км", ["detection_range=100km"]],
    [
      "detecting and engaging low-flying threats at ranges exceeding 3 km",
      ["engagement_range=3km"],
    ],
  ])("%s", (raw, expected) => expect(read(raw)).toEqual(expected));

  it.each([
    "The company pays a dividend, at a price of $0.70 per share.",
    "It costs $27,000 per flight hour.",
    "Вартість польоту становить 27 000 доларів на годину.",
    "At a cost it did not name, the firm's backlog rose to $35.6 billion.",
    "Сукупна вартість двох замовлень становить 369,1 млн євро.",
    "Суммарная стоимость уничтоженной техники составляет 3,4 млн долларов.",
  ])("no unit price: %s", (raw) =>
    expect(extractFacts(raw).specs.filter((s) => /cost|price/.test(s.key))).toEqual([]),
  );
});

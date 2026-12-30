import { describe, expect, it } from "vitest";
import { otherFigureVerdict, statementVerdict } from "@/entities/drone/statement-check";
import type { SpecAttribute } from "@/entities/drone/types";

const spec = (key: string, unit?: string): SpecAttribute => ({
  key,
  label: key,
  ...(unit ? { unit, canonicalUnit: unit } : {}),
  claims: [],
  discoveredBy: "ai",
});

/** The claims the formal audit answered "no" to although the verifier had passed them. */
const audited: [string, SpecAttribute, string, string][] = [
  [
    "order backlog",
    spec("order_backlog"),
    "40 aircraft",
    "As of September 2026, the L-39NG Skyfox order backlog stood at 40 aircraft.",
  ],
  [
    "a quantity that is only planned",
    spec("quantity"),
    "five",
    "Now we will build five Vectis aircraft with our own investment, Taiclet said.",
  ],
  [
    "an additional quantity under discussion",
    spec("additional_quantity"),
    "12 aircraft",
    "The delivery of an additional 12 L-39NGs is being discussed.",
  ],
  [
    "a development time",
    spec("development_time"),
    "15 months",
    "The latest tests took Block 2C+RM from concept to testing in 15 months.",
  ],
  [
    "a target range",
    spec("range", "km"),
    "range to at least 1,000 kilometers",
    "Lockheed Martin competes to extend PrSM missile range to at least 1,000 kilometers",
  ],
  [
    "the wider platform's range",
    spec("range", "km"),
    "3,000 nautical miles (≈ 5556 km)",
    "Kratos states that the broader Valkyrie platform can travel more than 3,000 nautical miles.",
  ],
  [
    "a price with no figure",
    spec("unit_price"),
    "millions of dollars",
    "The system costs millions of dollars.",
  ],
];

describe("statementVerdict", () => {
  it.each(audited)("doubts %s", (_name, attribute, value, passage) => {
    const v = statementVerdict(attribute, value, passage);
    expect(v).toMatchObject({ applicable: true, verdict: "uncertain" });
  });

  it("says nothing about an ordinary stated property", () => {
    const plain: [SpecAttribute, string, string][] = [
      [spec("range", "km"), "250 km", "The missile has a range of 250 km."],
      [spec("range", "km"), "up to 30 km", "It can engage targets up to 30 km away."],
      [spec("max_speed", "km/h"), "Mach 0.86", "Top speed is Mach 0.86."],
      [spec("length", "m"), "2.9 metres", "The drone is 2.9 metres long."],
      [
        spec("range", "km"),
        "3,000 nautical miles (≈ 5556 km)",
        "It can travel 3,000 nautical miles.",
      ],
      [spec("range", "km"), "до 30 км", "Дальність дії до 30 км."],
      [spec("range", "km"), "до 700 км", "Заявлена виробником дальність ходу становить до 700 км."],
      [spec("range", "km"), "до 40 км", "Дальность полета составляет до 40 км."],
      // What the system lets one do, or managed to do, is a property, not a target.
      [spec("range", "km"), "до 30 км", "Нова антена дозволяє збільшити дальність до 30 км."],
      [spec("range", "km"), "до 30 км", "Ретранслятор позволяет увеличить дальность до 30 км."],
      [spec("deploy_time", "min"), "до 5 хвилин", "Система дає змогу скоротити час до 5 хвилин."],
      [spec("range", "km"), "до 30 км", "Удалось увеличить дальность до 30 км."],
      [spec("unit_price"), "$15,000", "Each costs $15,000."],
      [spec("range", "km"), "range of 20 kilometers", "It has a range of 20 kilometers."],
      [spec("warhead", "kg"), "30kg warhead", "It carries a 30kg warhead."],
    ];
    for (const [attribute, value, passage] of plain)
      expect(statementVerdict(attribute, value, passage), value).toEqual({ applicable: false });
  });

  it("doubts what the second audit found wrong: use costs, procurement, fragments, bare counts", () => {
    const doubted: [SpecAttribute, string, string][] = [
      [
        spec("unit_cost"),
        "$1.50",
        "The company puts the firing cost at approximately $1.50 per shot.",
      ],
      [spec("unit_cost"), "less than $10", "AV has said each LOCUST shot costs less than $10."],
      [
        spec("procurement_time", "d"),
        "8 days",
        "The Army bought 13,000 interceptors within eight days.",
      ],
      [spec("deployment_duration"), "over 30 months", "Deployed for over 30 consecutive months."],
      [spec("required_fleet_size"), "eight", "compared with a stated requirement of eight"],
      [spec("length", "m"), "long, has a 2.9 metres", "long, has a 2.9 metres"],
      [spec("warhead", "kg"), "15 kg, of which warhead", "15 kg, of which warhead"],
      [spec("weight", "kg"), "500-pound class", "It should be a 500-pound class weapon"],
      [spec("unit_weight"), "3", "fielded three Corsair drone boats"],
      // The post-path sample of deterministic-26 (2026-12-19).
      [
        spec("advance_payment"),
        "€560 million",
        "An advance payment of €560 million is to be made immediately after the contract is signed",
      ],
      [spec("production_timeline"), "18", "Производственную инфраструктуру создали за 18 месяцев"],
      [spec("delivery_year"), "2027", "deliveries will take place during 2027"],
      [
        spec("engagement_cycle_time", "s"),
        "кілька секунд",
        "скоротити цикл від виявлення цілі до відкриття вогню до кількох секунд",
      ],
      [spec("range", "km"), "до 500 км", "Компанія планує збільшити дальність до 500 км."],
      [spec("range", "km"), "до 500 км", "Разработчики намерены довести дальность до 500 км."],
      [
        spec("range", "km"),
        "до 500 км",
        "Разработчики намереваются увеличить дальность до 500 км.",
      ],
      [spec("contract_value_usd"), "$40 million", "The contract is worth $40 million."],
    ];
    for (const [attribute, value, passage] of doubted)
      expect(statementVerdict(attribute, value, passage), value).toMatchObject({
        applicable: true,
        verdict: "uncertain",
      });
  });

  it("does not doubt a cost per shot filed as one, or a measured figure", () => {
    expect(statementVerdict(spec("cost_per_shot"), "$10", "Each shot costs $10.")).toEqual({
      applicable: false,
    });
    expect(statementVerdict(spec("length", "m"), "3 m", "It is 3 m long.")).toEqual({
      applicable: false,
    });
  });

  it("never fails a claim, only doubts it", () => {
    for (const [, attribute, value, passage] of audited)
      expect(statementVerdict(attribute, value, passage)).not.toHaveProperty("verdict", "fail");
  });

  // Hand-read among the verified claims of 2026-12-21: each figure is in the post, beside the
  // system's name, and is not the attribute it is filed under.
  it.each<[string, SpecAttribute, string, string, string]>([
    [
      "number_in_name",
      spec("missiles"),
      "4 missile",
      "Israel has flown its new Arrow 4 missile interceptor.",
      "en",
    ],
    [
      "number_in_name",
      spec("missiles"),
      "30 missile",
      "An Aster 30 missile can shoot down ballistic targets.",
      "en",
    ],
    [
      "number_in_name",
      spec("missiles"),
      "2 missiles",
      "It fires laser-guided Mach 2 missiles.",
      "en",
    ],
    [
      "number_in_name",
      spec("missiles"),
      "11356",
      "It was tested on a project 11356 missile frigate.",
      "en",
    ],
    ["number_in_name", spec("missiles"), "15", "Фрегат несе ракети Aster 15.", "uk"],
    [
      "number_in_name",
      spec("missiles"),
      "11356",
      "Комплекс испытали на корабле проекта 11356.",
      "ru",
    ],
    [
      "traded_count",
      spec("missiles"),
      "400",
      "Germany has agreed to purchase around 400 missiles.",
      "en",
    ],
    [
      "traded_count",
      spec("missiles"),
      "620 ракет",
      "Торік компанія поставила близько 620 ракет.",
      "uk",
    ],
    [
      "traded_count",
      spec("missiles"),
      "400 ракет",
      "Согласовали заказ примерно на 400 ракет.",
      "ru",
    ],
    [
      "one_flight",
      spec("range", "km"),
      "1,408",
      "The tanker flew 1,408 km nonstop on its ferry flight.",
      "en",
    ],
    [
      "one_flight",
      spec("endurance", "h"),
      "3 hours",
      "It took off and landed 3 hours later.",
      "en",
    ],
    [
      "one_flight",
      spec("range", "km"),
      "30 км",
      "Дрон подолав майже 30 км в один бік до позиції.",
      "uk",
    ],
    [
      "one_flight",
      spec("range", "km"),
      "421 км",
      "Аппарат преодолел 421 км между островами.",
      "ru",
    ],
    [
      "one_flight",
      spec("speed", "km/h"),
      "727",
      "It set a two-way speed of 727 km/h over 100 metres.",
      "en",
    ],
    [
      "one_flight",
      spec("altitude", "ft"),
      "19,000 feet",
      "The Stingray then flew 875 miles nonstop at 19,000 feet along a preset route.",
      "en",
    ],
    // A feat stays one beside a capability word.
    [
      "one_flight",
      spec("max_speed", "km/h"),
      "400 км/год",
      "UX2 досяг максимальної швидкості 400 км/год, встановивши рекорд.",
      "uk",
    ],
    [
      "planned_figure",
      spec("laser_power", "kW"),
      "500",
      "The firm has been selected to develop a containerized 500-kilowatt laser system.",
      "en",
    ],
    [
      "planned_figure",
      spec("range", "km"),
      "80 km",
      "The new motor will increase the range to 80 km.",
      "en",
    ],
    // The whole-sentence rule, which a reader's vote can lift, and not the unliftable one.
    ["plan", spec("range", "km"), "80 km", "It should be noted that its range is 80 km.", "en"],
    ["plan", spec("range", "km"), "80 km", "As planned, the drone has a range of 80 km.", "en"],
    [
      "plan",
      spec("range", "km"),
      "80 km",
      "The unit aims to field 50 drones with a range of 80 km.",
      "en",
    ],
    // Of "from … to" the first figure is today's, which only the whole sentence puts in doubt.
    [
      "plan",
      spec("range", "km"),
      "1,650",
      "The tank would extend the range from 1,650 km to 2,700 km.",
      "en",
    ],
    [
      "planned_figure",
      spec("range", "km"),
      "2,700",
      "The tank would extend the range from 1,650 km to 2,700 km.",
      "en",
    ],
    ["programme_money", spec("unit_cost"), "$1.2B", "The programme brought in $1.2B.", "en"],
    [
      "programme_money",
      spec("unit_cost"),
      "$100 billion",
      "The programme for a new aircraft costs $100 billion.",
      "en",
    ],
    // A clause that goes on with the flight before it.
    [
      "one_flight",
      spec("speed", "mph"),
      "358 mph",
      "It then flew 875 miles nonstop, taking 3 hours and 10 minutes and reaching 358 mph.",
      "en",
    ],
    [
      "one_flight",
      spec("altitude", "ft"),
      "19,000",
      "It flew for hours and reached 19,000 ft.",
      "en",
    ],
    ["one_flight", spec("speed", "km/h"), "727", "Two-way speed: 727 km/h.", "en"],
    [
      "programme_money",
      spec("unit_cost"),
      "$1.5 billion",
      "The programme has brought in more than $1.5 billion.",
      "en",
    ],
    [
      "without_it",
      spec("guidance"),
      "GPS",
      "Designed to operate in GPS-denied environments.",
      "en",
    ],
    ["without_it", spec("guidance"), "GNSS", "It flies without reliance on GNSS.", "en"],
    ["without_it", spec("guidance"), "GPS", "Дрон виконує завдання без сигналу GPS.", "uk"],
    ["without_it", spec("guidance"), "GPS", "Работает при отсутствии GPS-сигнала.", "ru"],
    [
      "speed_limit",
      spec("speed", "km/h"),
      "161 km/h",
      "A 161 km/h cap along the front is blocking interceptors.",
      "en",
    ],
    [
      "speed_limit",
      spec("speed", "km/h"),
      "161 км/год",
      "Швидкість термінала обмежена до 161 км/год.",
      "uk",
    ],
    [
      "speed_limit",
      spec("speed", "km/h"),
      "161 км/ч",
      "Скорость терминала ограничена 161 км/ч.",
      "ru",
    ],
    [
      "target_speed",
      spec("speed", "km/h"),
      "60",
      "He described a target 10 inches wide and flying at 60 km/h.",
      "en",
    ],
    [
      "deal_value",
      spec("unit_cost"),
      "$11.1 million",
      "The kits were bought under an $11.1 million order.",
      "en",
    ],
    ["deal_value", spec("unit_price"), "300 млн", "Уряд оголосив пакет на 300 млн доларів.", "uk"],
    ["deal_value", spec("unit_price"), "300 млн", "Подписан контракт на 300 млн долларов.", "ru"],
    [
      "cost_of_use",
      spec("unit_cost"),
      "27 тисяч",
      "Година польоту винищувача коштує 27 тисяч доларів.",
      "uk",
    ],
    [
      "cost_of_use",
      spec("unit_cost"),
      "3 доллара",
      "Стоимость одного выстрела составляет 3 доллара.",
      "ru",
    ],
    ["cost_of_use", spec("unit_cost"), "$35,000", "It costs $35,000 per flight hour.", "en"],
    ["on_water", spec("range_land", "km"), "8 km", "It covers 8 km on water.", "en"],
    ["on_water", spec("range_land", "km"), "8 км", "Запас ходу на воді — 8 км.", "uk"],
    ["on_water", spec("range_land", "km"), "8 км", "Запас хода на воде — 8 км.", "ru"],
  ])("doubts a figure of another kind (%s): %s %s in %s", (rule, attribute, value, passage) => {
    expect(statementVerdict(attribute, value, passage.toLowerCase(), passage)).toMatchObject({
      applicable: true,
      rule: `attribute_words.${rule}`,
      verdict: "uncertain",
    });
  });

  it.each<[SpecAttribute, string, string]>([
    [spec("missiles"), "32 Missile", "Naval Drone With 32 Missile Cells Unveiled"],
    [spec("missiles"), "8 missiles", "The Aster 30 battery fires 8 missiles."],
    [spec("missiles"), "12 ракет", "Комплекс несе 12 ракет."],
    [spec("missiles"), "12 ракет", "Боекомплект составляет 12 ракет."],
    [spec("range", "km"), "250 km", "It flew at the show and can reach up to 250 km."],
    [spec("range", "km"), "30 км", "Дрон, який подолав перешкоди, має дальність до 30 км."],
    [spec("range", "km"), "30 км", "Дальность полёта составляет 30 км."],
    [spec("flight_distance", "km"), "421 km", "The aircraft flew 421 km."],
    // A feat's own attribute, and a plan that is about something else than the figure.
    [spec("ground_speed", "mph"), "358 mph", "It reached a ground speed of 358 mph."],
    [spec("range", "km"), "80 km", "With a range of 80 km, it is selected to develop the fleet."],
    [spec("unit_cost"), "$1.1 billion", "One Patriot battery costs about $1.1 billion."],
    [spec("unit_cost"), "$1.1 billion", "A Patriot battery costs $1.1 billion."],
    [spec("unit_cost"), "$2 billion", "Each submarine costs $2 billion."],
    [spec("unit_cost"), "1 мільярд", "Один комплекс Patriot коштує 1 мільярд доларів."],
    [spec("range", "km"), "2,300 km", "It broke the national record; its range is up to 2,300 km."],
    [spec("unit_cost"), "1.5 мільярда", "Вартість однієї батареї Patriot 1.5 мільярда доларів."],
    // A flight or a feat in another clause than the figure's.
    [spec("speed", "km/h"), "120 km/h", "First flown in 2019, the drone has a speed of 120 km/h."],
    [spec("speed", "km/h"), "130 km/h", "The TB2, which first flew in 2014, cruises at 130 km/h."],
    [spec("ceiling", "m"), "7,600 m", "It has flown 750,000 hours and has a ceiling of 7,600 m."],
    [spec("range", "km"), "500 km", "The ferry range is 900 km and the combat range is 500 km."],
    [spec("speed", "km/h"), "250 km/h", "It has a maximum ground speed of 250 km/h."],
    [spec("range", "km"), "30 км", "Дрон преодолел систему ПВО, его дальность 30 км."],
    [
      spec("guidance"),
      "GPS",
      "It uses GPS waypoints and also works in jammed areas without satellite links.",
    ],
    [spec("guidance"), "GPS-denied capable", "Built for GPS-denied environments."],
    [spec("guidance"), "GPS", "Наведення за GPS та інерціальною системою."],
    [spec("guidance"), "GPS", "Наведение по GPS и инерциальной системе."],
    [spec("speed", "km/h"), "800 km/h", "It can reach 800 km/h only during limited sections."],
    [spec("max_speed"), "Mach 5", "It strikes targets at long range while travelling at Mach 5."],
    [spec("unit_cost"), "$1.4 million", "Under the contract each missile costs $1.4 million."],
    [spec("unit_cost"), "7000 доларів", "Вартість дрона за контрактом — 7000 доларів."],
    [spec("unit_cost"), "7000 долларов", "По контракту цена дрона — 7000 долларов."],
    [spec("range_land", "km"), "40 km", "It covers 40 km on land and 8 km on water."],
    [spec("range_water", "km"), "8 km", "It covers 8 km on water."],
  ])("says nothing about the same words around a property: %o %s", (attribute, value, passage) => {
    expect(statementVerdict(attribute, value, passage.toLowerCase(), passage)).toEqual({
      applicable: false,
    });
  });
});

/** What the first 40 searches brought and the verifier passed as confirmed (2026-12-25). */
describe("figures that are no property of the system, from searched pages", () => {
  const rule = (key: string, unit: string | undefined, value: string, passage: string) => {
    const v = otherFigureVerdict(spec(key, unit), value, passage.toLowerCase());
    return v.applicable ? v.rule : undefined;
  };
  const locust =
    "The X3 was designed to be a Group 3 killer, Group 3 UAVs having a take-off mass between 25 and 600 kg, an operating altitude up to 18,000 ft and an operating speed under 250 kts (463 km/h).";

  it("holds the limits of a class of drones, and not those of the target it is made for", () => {
    expect(rule("altitude", "m", "operating altitude up to 18,000 ft", locust)).toBe(
      "attribute_words.class_figure",
    );
    expect(rule("speed", "km/h", "250", locust)).toBe("attribute_words.class_figure");
    expect(rule("weight_launch", "kg", "600", locust)).toBe("attribute_words.class_figure");
    expect(rule("target_weight_max", "kg", "600", locust)).toBeUndefined();
  });

  it("leaves the system's own figure when it is itself of the class", () => {
    expect(
      rule("range", "km", "500", "VICTOR is a Group 3 UAS with a range of 500 km."),
    ).toBeUndefined();
    expect(
      rule("range", "km", "9", "Made for Group 3 UAVs with small engines, but it reaches 9 km."),
    ).toBeUndefined();
    expect(
      rule("range", "km", "15", "It defeats Group 1-3 drones at a range of 15 km."),
    ).toBeUndefined();
  });

  it("holds the low end of a span as the highest, and the high end as the lowest", () => {
    const arrow = "Its envelope covered distances of 100 km and altitudes between 8 and 50 km.";
    expect(rule("target_altitude_max", "km", "8", arrow)).toBe("attribute_words.other_end");
    expect(rule("target_altitude_max", "km", "50", arrow)).toBeUndefined();
    expect(rule("target_altitude_min", "km", "50", arrow)).toBe("attribute_words.other_end");
    expect(rule("target_altitude_min", "km", "8", arrow)).toBeUndefined();
    expect(rule("altitude", "km", "8", arrow)).toBeUndefined();
    expect(rule("max_speed", "km/h", "180-200", "It flies at 180-200 km/h.")).toBeUndefined();
    expect(rule("payload_max", "kg", "1,500", "It lifts 900 to 1,500 kg.")).toBeUndefined();
  });

  it("holds the shortest range, and the near end of a reach, as the range", () => {
    const tor = "The 9K331 Tor-M1: with the 9M331 missile, minimum range of 1.5 km (0.9 mi).";
    for (const [value, text] of [
      ["1.5", tor],
      ["1", "The Tor-M1: with a new radar, minimum range 1 km (0.6 mi)."],
      ["5", "Мінімальна дальність становить 5 км."],
    ] as const)
      expect(rule("range", "km", value, text), text).toBe("attribute_words.other_end");
    const envelope = "It can engage a target at the range from 1,000 to 12,000 m.";
    expect(rule("engagement_range", "m", "1,000", envelope)).toBe("attribute_words.other_end");
    expect(rule("engagement_range", "m", "12,000", envelope)).toBeUndefined();
    expect(rule("range_min", "km", "1.5", tor)).toBeUndefined();
    expect(rule("engagement_range", "km", "1,5", "Минимальная дальность поражения 1,5 км.")).toBe(
      "attribute_words.other_end",
    );
    expect(rule("range_min", "m", "1,000", envelope)).toBeUndefined();
    // Minutes, and two distances.
    expect(rule("range", "km", "40", "Flight time 30 min range 40 km.")).toBeUndefined();
    const antenna = "It has a range of 40 km – 100 km with an external antenna.";
    expect(rule("range", "km", "40", antenna)).toBeUndefined();
    // One distance, not exactly known.
    expect(rule("range", "km", "400", "It flies 400 to 500 km.")).toBeUndefined();
    expect(rule("range", "km", "20", "The minimum range is 1 km and the range 20 km.")).toBe(
      undefined,
    );
    expect(
      rule("range", "km", "40", "It has a minimum guaranteed flight, and a range of 40 km."),
    ).toBeUndefined();
  });

  it("holds a muzzle velocity as a speed", () => {
    const guns = "The cannons fire 5,000 rounds a minute and have a muzzle velocity of 960 m/s.";
    expect(rule("speed", "m/s", "960", guns)).toBe("attribute_words.muzzle_velocity");
    expect(rule("muzzle_velocity", "m/s", "960", guns)).toBeUndefined();
    expect(rule("projectile_speed", "m/s", "960", guns)).toBeUndefined();
    const drives = "It has a high muzzle velocity and drives at 80 km/h.";
    expect(rule("max_speed", "km/h", "80", drives)).toBeUndefined();
    expect(
      rule("max_speed", "km/h", "90", "With a muzzle velocity of 960 m/s, it drives at 90 km/h."),
    ).toBeUndefined();
  });

  it("holds what a part costs as the price of the whole", () => {
    expect(
      rule(
        "unit_cost",
        undefined,
        "200",
        'У "Гербері" вся електроніка коштує не більше 100-200 доларів, а двигун дорожчий.',
      ),
    ).toBe("attribute_words.part_price");
    expect(
      rule(
        "unit_cost",
        undefined,
        "$15,000",
        "The APKWS II guidance section has a unit cost between $15,000 and $20,000, with the rocket motor and warhead adding a few thousand dollars more.",
      ),
    ).toBe("attribute_words.part_price");
    expect(
      rule("unit_cost", undefined, "$20,000", "The drone costs $20,000 and its engine costs $900."),
    ).toBeUndefined();
  });

  it("leaves the system's own figure in sentences that only look like these", () => {
    const own: [string, string | undefined, string, string][] = [
      ["range", "km", "500", "VICTOR is a runway-independent Group 3 UAS with a range of 500 km."],
      ["endurance", "h", "10", "It is a VTOL Group 3 UAS that can stay aloft for 10 hours."],
      ["range", "km", "15", "Coyote is designed to defeat Group 1-3 UAS with a range of 15 km."],
      ["range", "km", "5", "It shoots down Group 3 drones that threaten bases at up to 5 km."],
      ["range", "km", "4", "It engages Group 2 drones with 30 mm rounds out to 4 km."],
      ["unit_cost", undefined, "500", "FPV-дрон з тепловізійною камерою коштує 500 доларів."],
      ["unit_cost", undefined, "1000", "Дрон с тепловизионной камерой стоит 1000 долларов."],
      ["unit_cost", undefined, "20,000", "The drone with its two engines costs $20,000."],
      ["unit_cost", undefined, "800", "The interceptor without batteries costs $800."],
      [
        "max_range",
        "km",
        "300",
        "The A and B have a maximum range of 300 and 500 km respectively.",
      ],
      ["max_speed", "km/h", "150", "Orlan-10 and Orlan-30 reach 150 and 180 km/h."],
      [
        "speed",
        "km/h",
        "90",
        "It stops class 1 drones weighing up to 25 kg and has a speed of 90 km/h.",
      ],
      ["altitude", "km", "5", "It defeats Group 3 drones (up to 600 kg) at altitudes up to 5 km."],
      ["altitude", "km", "8", "It hits class 1 drones weighing up to 25 kg out to 8 km."],
      ["range", "km", "8", "It destroys Group 1-2 drones (up to 55 lb) with a laser at 8 km."],
      ["max_payload", "kg", "50", "It can deliver 50 kg to 300 km."],
      ["max_payload", "kg", "5", "Дрон доставляє 5 кг до 20 км."],
      ["max_speed", "km/h", "Mach 5", "It flies at Mach 5 - 6,100 km/h."],
      ["unit_cost", undefined, "800", "The FPV drone with 2 batteries costs $800."],
      ["unit_cost", undefined, "800", "A drone with a 640x512 thermal camera costs $800."],
      [
        "unit_cost",
        undefined,
        "800",
        "A drone with an uncooled infrared thermal imaging camera costs $800.",
      ],
      ["unit_cost", undefined, "800", "A drone carrying a thermal camera costs $800."],
      [
        "unit_cost",
        undefined,
        "800",
        "The drone built from cheap components has a unit price of $800.",
      ],
      ["max_range", "km", "1500", "It reaches 1500 km; others say 1,500 to 2,000 km."],
    ];
    for (const [key, unit, value, passage] of own)
      expect(rule(key, unit, value, passage), passage).toBeUndefined();
  });

  it("reads a span with the unit after both ends, and small decimals as decimals", () => {
    for (const s of ["between 8 km and 50 km", "від 8 км до 50 км", "8…50 km"])
      expect(rule("altitude_max", "km", "8", `It works at ${s}.`), s).toBe(
        "attribute_words.other_end",
      );
    expect(rule("max_speed", "km/h", "180", "It flies from 180 km/h to 250 km/h.")).toBe(
      "attribute_words.other_end",
    );
    expect(rule("altitude_max", "km", "0.125", "It works from 0.125 to 0.5 km.")).toBe(
      "attribute_words.other_end",
    );
  });

  it("stays fast on text written to slow it down", () => {
    const at = performance.now();
    for (const junk of [
      "1".repeat(50_000),
      "1,".repeat(25_000),
      "group 3 uavs with ".repeat(3_000),
    ])
      for (const key of ["altitude_max", "altitude", "unit_cost"])
        rule(key, "km", "8", `${junk} between 8 and 50 km`);
    expect(performance.now() - at).toBeLessThan(1_000);
  });
});

describe("a range on land beside one on water, and a radius", () => {
  const labelled = (key: string, label: string): SpecAttribute => ({ ...spec(key, "km"), label });
  const both = "The robot can cover up to 60 km on land and up to 8 km on water, carrying 200 kg.";
  const miles = "Triton can travel 60 km (37 miles) on land and 8 km (5 miles) on water.";
  const uk = "Запас ходу становить до 60 км водою та до 20 км суходолом.";

  it.each<[string, SpecAttribute, string, string]>([
    ["on_water", spec("range_land", "km"), "up to 8 km", both],
    ["on_land", spec("range_water", "km"), "60 km", both],
    ["on_water", spec("range_land", "km"), "8 km", miles],
    ["on_land", labelled("range", "Запас ходу водою"), "до 20", uk],
    ["on_water", spec("range_land", "km"), "8 km", "Range on land 60 km, on water 8 km."],
    ["on_water", spec("range_land", "km"), "8 км", "На суші — 60 км, на воді — 8 км."],
    ["radius", spec("range", "km"), "110 км", "The Berkut has a flight radius up to 110 km."],
    ["radius", spec("range", "km"), "110 км", "Бойовий радіус становить до 110 км."],
    ["radius", spec("range", "km"), "40 km", "It has a 40 km operational radius."],
    ["radius", spec("range", "km"), "110 km", "A combat radius of 68 miles (110 km)."],
    ["radius", spec("range", "km"), "50 km", "A combat radius of 40-50 km."],
    ["radius", spec("range", "km"), "650 km", "Combat radius 650 km, range 2000 km."],
    ["on_water", spec("range_land", "km"), "8 km", "On water 8 km on land 60 km."],
    ["on_water", spec("range_land", "km"), "8 км", "По воде 8 км по суше 60 км."],
  ])("holds %s", (rule, attribute, value, passage) => {
    const folded = passage.toLowerCase();
    expect(otherFigureVerdict(attribute, value, folded)).toMatchObject({
      applicable: true,
      rule: `attribute_words.${rule}`,
      verdict: "uncertain",
    });
  });

  it.each<[SpecAttribute, string, string]>([
    [spec("range_land", "km"), "up to 60 km", both],
    [spec("range_water", "km"), "8 km", both],
    [spec("range_land", "km"), "60 km", miles],
    [labelled("range", "Запас ходу водою"), "до 60", uk],
    [spec("range_land", "km"), "60 km", "Range on land 60 km, on water 8 km."],
    // Which of the two the figure is for is not said beside it.
    [spec("range_land", "km"), "60 km", "On land and on water it covers 60 km."],
    // The label asks for neither, so neither is wrong.
    [spec("range", "km"), "8 km", both],
    [labelled("range", "Combat radius"), "40 km", "It has a 40 km operational radius."],
    [spec("range", "km"), "80 km", "A range of 80 km and an operational radius of 40 km."],
    [spec("range", "km"), "80 km", "An operational radius of 40 km and a range of 80 km."],
    [spec("range", "km"), "160 km", "40 km operational radius and 160 km maximum range."],
    // As a page gave it, its own figure lost.
    [
      spec("range", "km"),
      "160",
      "On its product specifications kilometer operational radius and 160 kilometer maximum range.",
    ],
    ...(
      [
        ["2,000 km", "A combat radius of 650 km and a 2,000 km ferry range."],
        ["2000 km", "Combat radius 650 km, 2000 km range."],
        ["1500 km", "It has a combat radius of 700 km and can fly 1500 km one way."],
        ["800 km", "It has a large combat radius and can fly 800 km."],
        ["800 km", "It has a large combat radius and an 800 km maximum range."],
        ["160 км", "Бойовий радіус 40 км, 160 км максимальна дальність."],
        ["160 км", "Тактический радиус 40 км, запас хода 160 км."],
      ] as const
    ).map(([value, text]): [SpecAttribute, string, string] => [spec("range", "km"), value, text]),
    [spec("range_land", "km"), "60 km", "On water 8 km on land 60 km."],
    [spec("range_land", "km"), "60 km", "It goes 60 km on land 8 km on water."],
    // "Радіус дії" is how posts write a missile's reach too.
    [spec("range", "km"), "30 км", "Заявлений радіус дії становить 30 км."],
    [spec("engagement_range", "km"), "30 km", "A combat radius of 30 km."],
  ])("lets %o stand: %s in %s", (attribute, value, passage) => {
    expect(otherFigureVerdict(attribute, value, passage.toLowerCase()).applicable).toBe(false);
  });
});

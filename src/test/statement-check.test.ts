import { describe, expect, it } from "vitest";
import { statementVerdict } from "@/entities/drone/statement-check";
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
});

import { describe, expect, it } from "vitest";
import { cleanReading, extractedFigure, shownReading } from "@/entities/drone/claim-reading";
import { consensus, readFigure, spreadText } from "@/entities/drone/consensus";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { parseMoney } from "@/entities/normalization/currency";
import { currencyCode, formatMoney, formatMoneyText } from "@/entities/normalization/money-format";
import { procurementHaystack } from "@/entities/procurement/presentation";
import { groupSameDeal } from "@/entities/procurement/same-deal";
import type { Procurement } from "@/entities/procurement/types";
import { extractPrice } from "@/shared/infra/heuristics";

describe("formatMoney", () => {
  it.each([
    [2_000_000_000, "EUR", "€2 billion"],
    [2_000_000, "USD", "$2 million"],
    [1_500_000_000_000, "USD", "$1.5 trillion"],
    [1_295_000_000, "USD", "$1.3 billion"],
    [999_999, "USD", "$999,999"],
    [996_000_000, "USD", "$996 million"],
    [999_999_999, "USD", "$1 billion"],
    [210_000, "RUB", "₽210,000"],
    [0.7, "USD", "$0.70"],
    [80_000_000, "SEK", "SEK 80 million"],
    [-5_000_000, "GBP", "-£5 million"],
  ])("%d %s is %s", (amount, currency, text) => {
    expect(formatMoney(amount, currency)).toBe(text);
  });

  it("knows a currency from a symbol, a code or a word, and a physical unit is none", () => {
    expect(currencyCode("₽")).toBe("RUB");
    expect(currencyCode("usd")).toBe("USD");
    expect(currencyCode("євро")).toBe("EUR");
    for (const unit of ["km", "kg", "m", "units/month", "per flight hour", "", undefined])
      expect(currencyCode(unit)).toBeUndefined();
  });
});

describe("formatMoneyText", () => {
  it.each([
    ["3,5 млрд ЄВРО", "€3.5 billion"],
    ["$400 тисяч", "$400,000"],
    ["2000000000 EUR", "€2 billion"],
    ["12 мільярдів ДОЛАРІВ США", "$12 billion"],
    ["майже €2 млрд", "~€2 billion"],
    ["1,295 млрд ДОЛАРІВ", "$1.3 billion"],
    ["$11bn", "$11 billion"],
    ["100 million USD", "$100 million"],
    ["C$17 million", "C$17 million"],
    ["$7,4 млрд", "$7.4 billion"],
    ["210,000 RUBLES", "₽210,000"],
    ["понад €2,2 млрд", "more than €2.2 billion"],
    ["roughly $921 million USD", "~$921 million"],
    ["PLN 37 million", "PLN 37 million"],
    ["€2.42 billion ($2.67 billion)", "€2.42 billion ($2.67 billion)"],
    ["€100 million (US$112 million)", "€100 million ($112 million)"],
    ["1.4 billion koruna", "CZK 1.4 billion"],
    ["up to $5.6 billion", "up to $5.6 billion"],
    ["5,354 мільярда ДОЛАРІВ", "$5.35 billion"],
    ["77,108 мільйона ДОЛАРІВ", "$77.11 million"],
    ["37 000 РУБЛЕЙ", "₽37,000"],
    ["A$175 million", "A$175 million"],
    ["AUD 175 million", "A$175 million"],
    ["approximately $115-million", "~$115 million"],
    ["$100K", "$100,000"],
    ["80 million Swedish krona", "SEK 80 million"],
    ["~€22.5B", "~€22.5 billion"],

    ["1 900 000 ₽ RUB", "₽1.9 million"],
    ["$38,152,142.80", "$38.15 million"],
    ["50 mkr", "SEK 50 million"],
    ["$10 CAD", "C$10"],
    ["$55,000 - $140,000", "$55,000–$140,000"],
    ["5–7 тисяч доларів", "$5,000–$7,000"],
    ["$1000 (базова версія)", "$1,000 (базова версія)"],
    ["8.5 million hryvnias ()", "₴8.5 million"],
    ["$150–160 million", "$150 million–$160 million"],
    ["$500 to $1 million", "$500–$1 million"],
    ["between $3 million and $4 million", "$3 million–$4 million"],
    ["от 30 до 50 млн долларов", "$30 million–$50 million"],
  ])("%s → %s", (raw, text) => {
    expect(formatMoneyText(raw)).toBe(text);
  });

  it.each([
    ["$1.2345 billion", "$1.23 billion"],
    ["€1,0625 млрд", "€1.06 billion"],
    ["$12.3456M", "$12.35 million"],
    ["$0.1255", "$0.13"],
    ["$0.0005", "$0.0005"],
    ["$1.5tn", "$1.5 trillion"],
    ["$2–2.125 billion", "$2 billion–$2.13 billion"],
    ["€1,1–1,295 млрд", "€1.1 billion–€1.3 billion"],
    ["$5M-10M", "$5 million–$10 million"],
    ["5 млн руб.", "₽5 million"],
    ["5 млн дол. США", "$5 million"],
    ["10 млн рублів", "₽10 million"],
    ["$1.2M (2024-2026)", "$1.2 million (2024-2026)"],
  ])("%s → %s", (raw, text) => {
    expect(formatMoneyText(raw)).toBe(text);
  });

  it("does not take a model number after a price for a magnitude", () => {
    expect(formatMoneyText("$30,000 M982 Excalibur")).toBe("$30,000 M982 Excalibur");
    expect(formatMoneyText("$700 M4 carbines")).toBe("$700 M4 carbines");
    expect(formatMoneyText("$900 B-52")).toBe("$900 B-52");
    expect(extractPrice("$900 B-52")).toBe("$900");
    expect(parseMoney("$16 K9")?.amount).toBe(16);
  });

  it("changes a bound or a span only when it is the amount's own", () => {
    expect(formatMoneyText("under contract worth $5M")).toBe("under contract worth $5 million");
    expect(formatMoneyText("Over the next decade, $5bn")).toBe("Over the next decade, $5 billion");
    expect(formatMoneyText("до 2030 року $5 млрд")).toBe("до 2030 року $5 billion");
    expect(formatMoneyText("from Germany to Ukraine, $5M")).toBe(
      "from Germany to Ukraine, $5 million",
    );
  });

  it("takes pounds for money only in a price", () => {
    const thrust = "1.2 million pounds of thrust";
    expect(formatMoneyText(thrust)).toBe(thrust);
    expect(extractedFigure({ value: thrust })).toBe(thrust);
    expect(formatMoneyText("45 млн фунтів", { price: true })).toBe("£45 million");
  });

  it("keeps a record's currency that no lexicon knows", () => {
    expect(formatMoneyText("500 million", { currency: "INR", amount: true })).toBe(
      "INR 500 million",
    );
  });

  it("is quick on a long text", () => {
    const start = performance.now();
    formatMoneyText(`from${" ".repeat(4000)}x`);
    formatMoneyText(`from ${"1 to ".repeat(800)}`);
    formatMoneyText("1 000 ".repeat(700));
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("uses the record's currency for an amount that names none", () => {
    expect(formatMoneyText("30000000", { currency: "USD" })).toBe("$30 million");
    expect(formatMoneyText("191 131", { currency: "UAH" })).toBe("₴191,131");
    expect(formatMoneyText("10,000 to 25,000", { currency: "dollars" })).toBe("$10,000–$25,000");
    expect(formatMoneyText("1,5 млрд", { amount: true })).toBe("1.5 billion");
  });

  it("takes the currency of a bare amount from the quote that states the same amount", () => {
    const evidence = "order backlog rose to a record $35.6 billion, up from €28.8 billion";
    expect(formatMoneyText("35600000000", { evidence })).toBe("$35.6 billion");
    expect(
      formatMoneyText("1000000", { currency: "EUR", evidence: "cost around $1 million" }),
    ).toBe("$1 million");
  });

  it("restores an amount the reader cut, and only then", () => {
    const at = (raw: string, evidence: string) => formatMoneyText(raw, { evidence, amount: true });
    expect(at("$1", "argue for a $1.5T defense budget")).toBe("$1.5 trillion");
    expect(at("$200", "awarded approximately $200 Million in contracts")).toBe("$200 million");
    expect(at("€2", "Drops €2.5B to ~€22.5B, over €20 billion")).toBe("€2.5 billion");
    // The quote states the short amount itself, or another currency's, or nothing like it.
    expect(at("$3", "$3 per shot under a $3.5 billion deal")).toBe("$3");
    expect(at("$3", "a €3.5 billion deal")).toBe("$3");
    expect(at("$5", "five dollars a shot under a $50 million programme")).toBe("$5");
    expect(at("$890", "40,000 ($890) starting in the new year")).toBe("$890");
  });

  it.each([
    "10,000 units per year",
    "300 ед. в месяц",
    "2024",
    "5 t",
    "low-cost",
    "one third",
    "try 5",
    "mid three-digit millions of euros",
    "Estimated cost $300 to $1,600 USD(depending on configuration)",
    "$2.5 mln",
    "$2,5 мільйонами",
    "3–5,5 млн рублів (37–67 тисяч доларів)",
    "1'000'000 CHF",
    "",
  ])("leaves %j as it is", (raw) => {
    expect(formatMoneyText(raw)).toBe(raw);
  });

  it("gives a text it can read again as the same amount", () => {
    for (const currency of ["USD", "EUR", "RUB", "AUD", "SEK", "CZK"])
      for (const amount of [450, 37_000, 2_140_000_000, 1.5e12])
        expect(parseMoney(formatMoney(amount, currency))).toMatchObject({ amount, currency });
  });
});

describe("reading an amount", () => {
  it("never cuts an amount short", () => {
    expect(extractPrice("Hegseth argues for a $1.5T defense budget")).toBe("$1.5T");
    expect(extractPrice("Air Force issues massive $16B contract")).toBe("$16B");
    expect(extractPrice("awarded approximately $200 Million in contracts")).toBe("$200 Million");
    expect(extractPrice("a $115-million order")).toBe("$115 million");
    expect(extractPrice("worth $1.5Q")).toBeUndefined();
  });

  it("reads trillions, and T only glued to a figure with its symbol", () => {
    expect(parseMoney("$1.5 trillion")?.amount).toBe(1.5e12);
    expect(parseMoney("2 трлн рублей")).toMatchObject({ amount: 2e12, currency: "RUB" });
    expect(parseMoney("$900 T-72")?.amount).toBe(900);
  });

  it("reads three decimals before a million as decimals where the comma is one", () => {
    expect(parseMoney("77,108 мільйона доларів")?.amount).toBeCloseTo(77.108e6);
    expect(parseMoney("$2.125 million")?.amount).toBe(2.125e6);
    expect(parseMoney("$1,274 million")?.amount).toBe(1.274e9);
  });
});

const claim = (value: number | string, source: string, extra: Partial<SpecClaim> = {}) =>
  ({ value, source, date: "2026-11-01", ...extra }) as SpecClaim;
const price = (unit: string | undefined, claims: SpecClaim[]) =>
  ({
    key: "unit_cost",
    label: "Unit cost",
    semantic: "cost.unit",
    ...(unit ? { unit } : {}),
    claims,
  }) as SpecAttribute;

describe("a system's prices", () => {
  it("shows the consensus, the spread and each source's bound as money", () => {
    const { figure: c, sources } = readFigure(
      price("USD", [
        claim(30_000_000, "A", { evidence: "costs $30 million" }),
        claim(50_000_000, "B", { evidence: "costs $50 million" }),
        claim("less than $60 million", "C", { evidence: "less than $60 million" }),
      ]),
    );
    expect(c.display).toBe("$50 million");
    expect(spreadText(c)).toBe("$30 million–$50 million");
    expect(sources.map((s) => s.value)).toEqual(["$30 million", "$50 million", "≤$60 million"]);
  });

  it("writes a price in words as money", () => {
    expect(consensus(price(undefined, [claim("220 тис. грн", "A")])).display).toBe("₴220,000");
  });

  it("keeps the unit of a price that no median could be taken over", () => {
    expect(consensus(price("₽", [claim("660 000", "A")])).display).toBe("₽660,000");
    expect(consensus(price("EUR", [claim("95 млн", "A")])).display).toBe("€95 million");
    // The attribute's currency is another source's: this claim's own quote says dollars.
    const mixed = price("EUR", [
      claim(1_000_000, "A", { evidence: "cost around $1 million apiece" }),
      claim("$450,000", "B", { evidence: "around $450,000" }),
    ]);
    expect(consensus(mixed).display).toBe("$1 million");
  });

  it("never shows a price in a measured unit an earlier reading left on the attribute", () => {
    const spec = {
      ...price(undefined, [claim(3_800_000, "A", { evidence: "costs roughly $3.8 million" })]),
      canonicalUnit: "km",
    };
    expect(consensus(spec).display).toBe("$3.8 million");
  });

  it("leaves a measured figure in its unit", () => {
    const c = { observedSpread: { min: 40, max: 60 } };
    expect(spreadText(c)).toBe("40–60");
    expect(spreadText({})).toBe("");
  });

  it("shows a claim as money without changing what the second reader is asked", () => {
    const spec = price("USD", []);
    const c = claim(1_000_000, "A", { raw: "around $1 million", evidence: "around $1 million" });
    expect(shownReading(spec, c)).toBe("~$1 million");
    const bare = claim(1_000_000, "A");
    expect(shownReading(spec, bare)).toBe("$1 million");
    expect(cleanReading(spec, bare)).not.toContain("million");
  });

  it("shows a long claim with its own bound and currency", () => {
    const text = (s: string) => ({ raw: s, evidence: s });
    const anthem = claim(
      1_000_000,
      "A",
      text("Specifically in this case Anthem has declared cost of less than $1 million per unit."),
    );
    expect(shownReading(price("USD", []), anthem)).toBe("less than $1 million");
    const euros = claim(
      40_000,
      "A",
      text("The drone costs about 40,000 euros according to the company that makes it in Kyiv."),
    );
    expect(shownReading(price("USD", []), euros)).toBe("~€40,000");
  });

  it("never makes money of another attribute's figure", () => {
    const range = { unit: "km", semantic: "range.max" };
    const c = claim(500, "A", { raw: "500", evidence: "flies 500 km for $500" });
    expect(shownReading(range, c)).toBe(cleanReading(range, c));
    const weight = claim(40_000, "A", { raw: "40 thousand pounds" });
    expect(shownReading({ unit: "kg", semantic: "mass.payload" }, weight)).not.toContain("£");
  });

  it("writes an extracted figure with its unit", () => {
    expect(extractedFigure({ value: 1_400_000, unit: "USD" })).toBe("$1.4 million");
    expect(extractedFigure({ value: 40, unit: "km" })).toBe("40 km");
    expect(extractedFigure({ value: "low-cost" })).toBe("low-cost");
  });
});

describe("a procurement amount elsewhere on the page", () => {
  const deal = (id: string, amount: string, notes = ""): Procurement => ({
    id,
    company: "Boeing",
    country: "US",
    amount,
    source: "Outlet",
    sourceUrl: "https://example.org/a",
    notes,
    createdAt: "2026-11-01",
  });

  it("is found by what the page shows and by what is stored", () => {
    const text = procurementHaystack(deal("a", "2000000000 EUR"));
    expect(text).toContain("€2 billion");
    expect(text).toContain("2000000000 eur");
  });

  it("folds two reads of one report that show the same amount", () => {
    const rows = [deal("a", "$1", "a $16B contract"), deal("b", "$16 billion")];
    expect(groupSameDeal(rows)).toHaveLength(1);
    expect(groupSameDeal([deal("a", "$1,231,000"), deal("b", "$1,234,900")])).toHaveLength(2);
  });
});

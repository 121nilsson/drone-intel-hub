import { describe, expect, it } from "vitest";
import {
  parseMagnitude,
  parseNumber,
  parseRange,
  qualifierBeforeFigure,
} from "@/entities/normalization/numeric";

describe("parseNumber", () => {
  it("treats a grouped comma as thousands and a short comma as a decimal", () => {
    expect(parseNumber("1,500")).toBe(1500);
    expect(parseNumber("1,5")).toBe(1.5);
    expect(parseNumber("0,500")).toBe(0.5);
    expect(parseNumber("2.5")).toBe(2.5);
    expect(parseNumber("1 500")).toBe(1500);
    expect(parseNumber("1\u00a0500")).toBe(1500);
  });

  it("returns undefined for empty or non-numeric text and does not throw", () => {
    expect(parseNumber("")).toBeUndefined();
    expect(parseNumber("km")).toBeUndefined();
    expect(parseNumber("—")).toBeUndefined();
  });
});

describe("parseMagnitude", () => {
  it("expands magnitude suffixes", () => {
    expect(parseMagnitude("25k")).toBe(25_000);
    expect(parseMagnitude("2.5M")).toBe(2_500_000);
    expect(parseMagnitude("500 млн")).toBe(500_000_000);
  });

  it("does not treat a bare m as million", () => {
    expect(parseMagnitude("2.5m")).toBeUndefined();
  });
});

describe("parseRange", () => {
  it("keeps an upper bound from becoming an exact point", () => {
    expect(parseRange("up to 120")).toEqual({ max: 120, qualifier: "up_to" });
    expect(parseRange("80–120")).toEqual({ min: 80, max: 120, qualifier: "range" });
    expect(parseRange("80 to 120")).toEqual({ min: 80, max: 120, qualifier: "range" });
    expect(parseRange("~80")).toEqual({ value: 80, qualifier: "approximate" });
    expect(parseRange("more than 100")).toEqual({ min: 100, qualifier: "greater_than" });
    expect(parseRange("at least 50")).toEqual({ min: 50, qualifier: "at_least" });
    expect(parseRange("less than 50")).toEqual({ max: 50, qualifier: "less_than" });
  });

  it("reads Ukrainian and Russian bounds, with or without their 'than'", () => {
    expect(parseRange("щонайменше 3,5")).toEqual({ min: 3.5, qualifier: "at_least" });
    expect(parseRange("не менше ніж 500")).toEqual({ min: 500, qualifier: "at_least" });
    expect(parseRange("не меньше чем 500")).toEqual({ min: 500, qualifier: "at_least" });
    expect(parseRange("не более чем 40")).toEqual({ max: 40, qualifier: "up_to" });
    expect(parseRange("не більше ніж 40")).toEqual({ max: 40, qualifier: "up_to" });
  });
});

describe("a figure given as an order of size", () => {
  const cases: [string, number][] = [
    ["in the order of 700", 700],
    ["on the order of 1,500", 1500],
    ["порядка 700", 700],
    ["ориентировочно 40", 40],
    ["порядку 700", 700],
    ["орієнтовно 6000", 6000],
  ];
  it.each(cases)("reads %s as about that figure", (text, value) => {
    expect(parseRange(text)).toEqual({ value, qualifier: "approximate" });
    expect(qualifierBeforeFigure(text)).toBe("approximate");
  });

  it("does not take an order, a sequence or a rule for one", () => {
    for (const text of [
      "an order of 700",
      "order of 700",
      "in order of 3",
      "in the order of magnitude",
      "порядок 700",
      "приказ 700",
      "замовлення 700",
      "у порядку черги 700",
      "в порядке очереди 700",
    ]) {
      expect(parseRange(text)).toBeUndefined();
      expect(qualifierBeforeFigure(text)).toBeUndefined();
    }
  });
});

describe("qualifierBeforeFigure", () => {
  it("reads a qualifier written directly before the figure", () => {
    expect(qualifierBeforeFigure("up to 500")).toBe("up_to");
    expect(qualifierBeforeFigure("range to at least 1,000")).toBe("at_least");
    expect(qualifierBeforeFigure("targets up to 100")).toBe("up_to");
    expect(qualifierBeforeFigure("speed of up to 500")).toBe("up_to");
    expect(qualifierBeforeFigure("(approximately 100")).toBe("approximate");
    expect(qualifierBeforeFigure("~80")).toBe("approximate");
    expect(qualifierBeforeFigure("more than 100")).toBe("greater_than");
  });

  it("reads Russian and Ukrainian qualifiers before the figure", () => {
    expect(qualifierBeforeFigure("не менее 500")).toBe("at_least");
    expect(qualifierBeforeFigure("до 500")).toBe("up_to");
    expect(qualifierBeforeFigure("понад 12")).toBe("greater_than");
    expect(qualifierBeforeFigure("щонайменше 3,5")).toBe("at_least");
  });

  it("ignores a qualifier that is not the figure's neighbour", () => {
    expect(
      qualifierBeforeFigure("The system, which can fly up to a point, weighs 40"),
    ).toBeUndefined();
    expect(qualifierBeforeFigure("it flies over the mountains at 40")).toBeUndefined();
  });

  it("finds nothing for a plain figure or text without a figure", () => {
    expect(qualifierBeforeFigure("500")).toBeUndefined();
    expect(qualifierBeforeFigure("exact 480")).toBeUndefined();
    expect(qualifierBeforeFigure("up to")).toBeUndefined();
  });
});

describe("parseMagnitude uses lexicon magnitudes", () => {
  it("expands Swedish and Ukrainian words", () => {
    expect(parseMagnitude("2 miljarder")).toBe(2e9);
    expect(parseMagnitude("50 miljoner")).toBe(50e6);
    expect(parseMagnitude("3 мільйонів")).toBe(3e6);
    expect(parseMagnitude("15 тыс.")).toBe(15e3);
  });
});

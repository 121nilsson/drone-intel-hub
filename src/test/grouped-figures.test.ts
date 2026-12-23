import { describe, expect, it } from "vitest";
import { grouped, groupedSpread } from "@/shared/ui/format";

describe("separators in the thousands of a figure", () => {
  it("go into a number with a unit after it, and a year keeps its form", () => {
    expect(grouped("10186 km")).toBe("10,186 km");
    expect(grouped("1500–2500 km")).toBe("1,500–2,500 km");
    expect(grouped("since 2026")).toBe("since 2026");
    expect(grouped("45.6 млн грн (оценка 2020 года)")).toBe("45.6 млн грн (оценка 2020 года)");
    expect(grouped("918.75 km/h")).toBe("918.75 km/h");
  });

  it("go into a spread, which has no unit, but never into decimals", () => {
    expect(groupedSpread("1800–2500")).toBe("1,800–2,500");
    expect(groupedSpread("0.12345–2")).toBe("0.12345–2");
    expect(groupedSpread("$30 million–$50 million")).toBe("$30 million–$50 million");
  });
});

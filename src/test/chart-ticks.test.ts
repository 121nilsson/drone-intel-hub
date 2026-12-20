import { describe, expect, it } from "vitest";
import { dateTick, instant } from "@/shared/ui/charts/plot-utils";

/** Axis labels read as dates, not cut-off ISO strings ("12-12T12:..."). */
describe("chart date labels", () => {
  it("drops the year and shows the hour only when there is one", () => {
    expect(dateTick("2026-12-12")).toBe("12-12");
    expect(dateTick("2026-12-12T00:00:00.000Z")).toBe("12-12");
    expect(dateTick("2026-12-12T12:00:00.000Z")).toBe("12-12 12:00");
    expect(dateTick("Kyiv Post daily")).toBe("Kyiv Post…");
  });

  it("names a moment by its date, with the time when it is not midnight UTC", () => {
    expect(instant(Date.UTC(2026, 10, 23))).toBe("2026-11-23");
    expect(instant(Date.UTC(2026, 10, 23, 6, 30))).toBe("2026-11-23 06:30");
  });
});

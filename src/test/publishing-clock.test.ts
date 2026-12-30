import { expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { reporting } from "@/shared/infra/analytics/reporting";

it("counts a post on the publishing clock only when its date has an hour", () => {
  const post = (publishedAt: string) =>
    ({ createdAt: "2026-11-03T12:00:00Z", publishedAt, sourceName: "S", text: "x" }) as RawDispatch;
  const start = Date.parse("2026-11-01T00:00:00Z");
  const charts = reporting(
    { start, end: start + 7 * 86_400_000, resolution: "day", section: 1 } as never,
    [post("2026-11-03"), post("2026-11-03T09:00:00.000Z")],
  );
  const clock = charts.find((c) => c.title === "Publishing clock")!;
  expect(JSON.stringify(clock)).toContain("1 known publication timestamps");
});

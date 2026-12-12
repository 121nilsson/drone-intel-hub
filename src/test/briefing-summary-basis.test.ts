import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { summaryBasis } from "@/features/briefing/summary-basis";

const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const WROTE = Date.parse("2026-12-12T08:00:00.000Z");

const post = (id: string, at: string, status: RawDispatch["status"] = "processed"): RawDispatch =>
  ({
    id,
    sourceId: "s",
    sourceName: "S",
    externalId: id,
    url: "https://x.example",
    text: "",
    publishedAt: at,
    createdAt: at,
    status,
  }) as RawDispatch;

describe("what the executive summary was written from", () => {
  it("counts the reports before the summary was written and the ones since", () => {
    const basis = summaryBasis(
      WROTE,
      [
        post("a", "2026-12-10T00:00:00.000Z"),
        post("b", "2026-12-12T07:00:00.000Z"),
        post("c", "2026-12-12T09:00:00.000Z"),
        post("d", "2026-12-12T11:00:00.000Z"),
      ],
      NOW,
    );
    expect(basis.reportsThen).toBe(2);
    expect(basis.reportsSince).toBe(2);
    expect(basis.text).toMatch(/^Written from 2 reports at .+; 2 more since\.$/);
  });

  it("leaves out a report older than the seven days the summary covered, and unprocessed ones", () => {
    const basis = summaryBasis(
      WROTE,
      [
        post("old", "2026-12-01T00:00:00.000Z"),
        post("queued", "2026-12-11T00:00:00.000Z", "pending" as RawDispatch["status"]),
        post("ok", "2026-12-11T00:00:00.000Z"),
      ],
      NOW,
    );
    expect(basis.reportsThen).toBe(1);
  });

  it("says none since, and uses the singular, when that is so", () => {
    const basis = summaryBasis(WROTE, [post("a", "2026-12-12T07:00:00.000Z")], NOW);
    expect(basis.text).toMatch(/^Written from 1 report at .+; none since\.$/);
  });

  it("does not count a report dated in the future", () => {
    expect(summaryBasis(WROTE, [post("f", "2026-12-13T00:00:00.000Z")], NOW).reportsSince).toBe(0);
  });
});

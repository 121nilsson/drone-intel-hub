import { describe, expect, it } from "vitest";
import { consensus } from "@/entities/drone/consensus";
import { claimTime, findStepChange } from "@/entities/drone/figure-drift";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";

/** [figure, outlet, date], each a report of its own post. */
type Row = [number | string, string, string, Partial<SpecClaim>?];

const spec = (rows: Row[]): SpecAttribute => ({
  key: "range",
  label: "Range",
  unit: "km",
  discoveredBy: "ai",
  claims: rows.map(([value, source, date, extra], i): SpecClaim => ({
    value,
    source,
    // Read today, published on the row's date: only the publication date places a figure in time.
    date: "2026-12-01T00:00:00.000Z",
    publishedAt: `${date}T00:00:00.000Z`,
    sourceId: `post-${i}`,
    evidence: `${value} km`,
    ...extra,
  })),
});

describe("a figure that changed over time", () => {
  it("is a step change when one early and two independent later sources split cleanly", () => {
    const c = consensus(
      spec([
        [1000, "alpha", "2024-03-01"],
        [3000, "bravo", "2026-02-10"],
        [3100, "charlie", "2026-03-05"],
      ]),
    );
    expect(c.disputed).toBe(false);
    expect(c.display).toBe("3100 km");
    expect(c.sources).toBe(2);
    expect(c.stepChange).toMatchObject({
      current: { value: 3100, display: "3100 km" },
      previous: { value: 1000, display: "1000 km" },
      since: "2026-02-10T00:00:00.000Z",
      previousUntil: "2024-03-01T00:00:00.000Z",
      sources: { current: 2, previous: 1 },
    });
  });

  it("stays disputed when the sources are interleaved in time", () => {
    const c = consensus(
      spec([
        [1000, "alpha", "2024-03-01"],
        [3000, "bravo", "2025-02-10"],
        [1000, "charlie", "2025-06-01"],
        [3000, "delta", "2026-03-05"],
      ]),
    );
    expect(c.disputed).toBe(true);
    expect(c.stepChange).toBeUndefined();
  });

  it("stays disputed with only one later source", () => {
    const c = consensus(
      spec([
        [1000, "alpha", "2024-03-01"],
        [1000, "bravo", "2024-09-01"],
        [3000, "charlie", "2026-03-05"],
      ]),
    );
    expect(c.disputed).toBe(true);
    expect(c.stepChange).toBeUndefined();
  });

  it("tolerates an old-figure straggler inside the overlap and not one outside it", () => {
    const base: Row[] = [
      [1000, "alpha", "2024-03-01"],
      [3000, "bravo", "2026-02-10"],
      [3100, "charlie", "2026-03-05"],
    ];
    const inside = consensus(spec([...base, [1000, "delta", "2026-03-01"]]));
    expect(inside.stepChange?.sources).toEqual({ current: 2, previous: 2 });
    expect(inside.stepChange?.previousUntil).toBe("2024-03-01T00:00:00.000Z");
    expect(inside.disputed).toBe(false);
    const outside = consensus(spec([...base, [1000, "delta", "2026-04-20"]]));
    expect(outside.stepChange).toBeUndefined();
    expect(outside.disputed).toBe(true);
  });

  it("does not count a repost of the new figure as a second later source", () => {
    const c = consensus(
      spec([
        [1000, "alpha", "2024-03-01"],
        [3000, "bravo", "2026-02-10"],
        [3000, "bravo", "2026-03-05"],
      ]),
    );
    expect(c.stepChange).toBeUndefined();
    expect(c.disputed).toBe(true);
  });

  it("lets a rejected claim take no part", () => {
    const rejected: Partial<SpecClaim> = {
      review: { verdict: "rejected", at: "2026-04-01T00:00:00.000Z", by: "analyst" },
    };
    // Without the rejected third source there is one later source only.
    const c = consensus(
      spec([
        [1000, "alpha", "2024-03-01"],
        [3000, "bravo", "2026-02-10"],
        [3100, "charlie", "2026-03-05", rejected],
      ]),
    );
    expect(c.stepChange).toBeUndefined();
    expect(c.sources).toBe(2);
  });

  it("behaves as before when no claim is dated by a post", () => {
    const undated = spec([
      [1000, "alpha", "2024-03-01"],
      [3000, "bravo", "2026-02-10"],
      [3100, "charlie", "2026-03-05"],
    ]);
    for (const claim of undated.claims) delete claim.sourceId;
    const c = consensus(undated);
    expect(c.disputed).toBe(true);
    expect(c.stepChange).toBeUndefined();
  });

  it("is not placed in time by a reference claim with no post", () => {
    const withReference = spec([
      [1000, "alpha", "2024-03-01"],
      [3000, "bravo", "2026-02-10"],
      [3100, "charlie", "2026-03-05"],
      [1000, "https://example.org/wiki", "2026-04-01"],
    ]);
    delete withReference.claims[3]!.sourceId;
    expect(consensus(withReference).stepChange).toBeUndefined();
  });

  it("uses the publication date a caller supplies instead of the read date", () => {
    // Everything was read on one day (a backfill); the posts say otherwise.
    const rows: Row[] = [
      [1000, "alpha", "2026-06-01"],
      [3000, "bravo", "2026-06-01"],
      [3100, "charlie", "2026-06-01"],
    ];
    expect(consensus(spec(rows)).stepChange).toBeUndefined();
    const publishedAt = new Map([
      ["post-0", "2024-03-01T00:00:00.000Z"],
      ["post-1", "2026-02-10T00:00:00.000Z"],
      ["post-2", "2026-03-05T00:00:00.000Z"],
    ]);
    expect(consensus(spec(rows), { publishedAt }).stepChange?.since).toBe(
      "2026-02-10T00:00:00.000Z",
    );
  });

  it("does not turn a bound into a step", () => {
    const c = consensus(
      spec([
        [1000, "alpha", "2024-03-01"],
        [3000, "bravo", "2026-02-10"],
        ["at least 3100", "charlie", "2026-03-05", { evidence: "at least 3100 km" }],
      ]),
    );
    expect(c.stepChange).toBeUndefined();
  });

  it("keeps agreeing figures undisputed and without a step", () => {
    const c = consensus(
      spec([
        [1000, "alpha", "2024-03-01"],
        [1050, "bravo", "2026-02-10"],
        [1100, "charlie", "2026-03-05"],
      ]),
    );
    expect(c.disputed).toBe(false);
    expect(c.stepChange).toBeUndefined();
  });
});

describe("findStepChange and claimTime", () => {
  const tol = { rel: 0.6, abs: 0 };
  const day = 86_400_000;

  it("needs a date for every source", () => {
    expect(
      findStepChange(
        [
          { value: 1000, at: 0 },
          { value: 3000, at: 100 * day },
          { value: 3100, at: undefined },
        ],
        tol,
      ),
    ).toBeUndefined();
  });

  it("will not call a new figure that predates the old regime's last report a step", () => {
    expect(
      findStepChange(
        [
          { value: 1000, at: 0 },
          { value: 1000, at: 200 * day },
          { value: 3000, at: 100 * day },
          { value: 3100, at: 300 * day },
        ],
        tol,
      ),
    ).toBeUndefined();
  });

  it("dates a claim by its publication date only, never by the date it was read", () => {
    const claim = { sourceId: "p", date: "2026-01-01T00:00:00.000Z" } as SpecClaim;
    // A re-analysis rewrites the read date for every post, newest first.
    expect(claimTime(claim)).toBeUndefined();
    expect(claimTime({ ...claim, publishedAt: "2025-03-03T00:00:00.000Z" })).toBe(
      Date.parse("2025-03-03T00:00:00.000Z"),
    );
    expect(claimTime(claim, new Map([["p", "2025-05-05T00:00:00.000Z"]]))).toBe(
      Date.parse("2025-05-05T00:00:00.000Z"),
    );
    expect(claimTime({ date: "2026-01-01T00:00:00.000Z" } as SpecClaim)).toBeUndefined();
  });
});

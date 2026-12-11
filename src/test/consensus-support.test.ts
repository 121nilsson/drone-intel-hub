import { describe, expect, it } from "vitest";
import { consensus } from "@/entities/drone/consensus";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { SourceInterest } from "@/entities/source/source-interest";

const spec = (rows: Array<[number, string]>): SpecAttribute => ({
  key: "range",
  label: "Range",
  unit: "km",
  discoveredBy: "ai",
  claims: rows.map(([value, source], i): SpecClaim => ({
    value,
    source,
    sourceId: `${source}|${i}`,
    date: `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
    evidence: `${value} km`,
  })),
});

const by =
  (map: Record<string, SourceInterest>) =>
  (c: SpecClaim): SourceInterest =>
    map[c.source] ?? "unknown";

describe("consensus support", () => {
  it("is own-side only when every counted source speaks for the system's side", () => {
    const c = consensus(
      spec([
        [100, "maker"],
        [110, "ministry"],
      ]),
      { interestOf: by({ maker: "own_side", ministry: "own_side" }) },
    );
    expect(c.support).toEqual({
      independent: 2,
      thirdParty: 0,
      ownSide: 2,
      unknown: 0,
      ownSideOnly: true,
    });
  });

  it("stops being own-side only as soon as one third party is counted", () => {
    const c = consensus(
      spec([
        [100, "maker"],
        [105, "teardown"],
      ]),
      { interestOf: by({ maker: "own_side", teardown: "third_party" }) },
    );
    expect(c.support).toMatchObject({ ownSide: 1, thirdParty: 1, ownSideOnly: false });
  });

  it("is not rescued by unknown sources, which are listed", () => {
    const c = consensus(
      spec([
        [100, "maker"],
        [105, "mystery"],
        [102, "other"],
      ]),
      { interestOf: by({ maker: "own_side" }) },
    );
    expect(c.support).toMatchObject({ ownSide: 1, unknown: 2, thirdParty: 0, ownSideOnly: true });
    expect(c.support!.independent).toBe(3);
  });

  it("counts a figure no source claims as nothing own-side", () => {
    const c = consensus(spec([[100, "mystery"]]), { interestOf: by({}) });
    expect(c.support!.ownSideOnly).toBe(false);
  });

  it("changes no value and no dispute, and is absent without the lookup", () => {
    const rows: Array<[number, string]> = [
      [100, "maker"],
      [900, "teardown"],
      [110, "ministry"],
    ];
    const plain = consensus(spec(rows));
    const withSupport = consensus(spec(rows), {
      interestOf: by({ maker: "own_side", ministry: "own_side", teardown: "third_party" }),
    });
    expect(plain.support).toBeUndefined();
    const { support: _support, ...rest } = withSupport;
    void _support;
    expect(rest).toEqual(plain);
    expect(withSupport.disputed).toBe(plain.disputed);
    expect(withSupport.display).toBe(plain.display);
  });

  it("counts a repost cluster once, as the original's side", () => {
    const base = spec([
      [100, "maker"],
      [100, "echo"],
    ]);
    const hash = "0123456789abcdef";
    const claims = base.claims.map((c) => ({ ...c, lineage: { contentHash: hash } }));
    const c = consensus(
      { ...base, claims },
      { interestOf: by({ maker: "own_side", echo: "third_party" }) },
    );
    expect(c.support).toMatchObject({ independent: 1, ownSide: 1, thirdParty: 0 });
  });
});

import { describe, expect, it } from "vitest";
import { claimDayText } from "@/entities/drone/claim-day";
import { alsoText, consensus } from "@/entities/drone/consensus";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";

/**
 * A post that gives a figure several values ("87 km from a fighter, 52 km from a drone") showed the
 * one whose claim had the highest id. The id is drawn at random when the post is read, so another
 * reading of the same post showed another figure.
 */

let ids = 0;
const said = (value: number | string, post: string, over: Partial<SpecClaim> = {}): SpecClaim =>
  ({
    id: `c${ids++}`,
    value,
    source: post.split("/")[0]!,
    sourceId: post,
    date: "2026-12-20T00:00:00.000Z",
    evidence: typeof value === "number" ? `${value} km` : value,
    ...over,
  }) as SpecClaim;

const range = (...claims: SpecClaim[]): SpecAttribute =>
  ({
    key: "range",
    label: "Range",
    unit: "km",
    semantic: "range.max",
    canonicalUnit: "km",
    discoveredBy: "ai",
    claims,
  }) as SpecAttribute;

/** Every order of the claims, each with the ids handed out the other way round. */
function* readings(s: SpecAttribute): Generator<SpecAttribute> {
  const orders = (left: SpecClaim[]): SpecClaim[][] =>
    left.length < 2
      ? [left]
      : left.flatMap((c, i) => orders(left.filter((_, k) => k !== i)).map((rest) => [c, ...rest]));
  for (const claims of orders(s.claims)) {
    yield { ...s, claims };
    yield { ...s, claims: claims.map((c, i) => ({ ...c, id: `r${claims.length - i}` })) };
  }
}

describe("a report that gives a figure several values", () => {
  /** The one result every order and every set of ids gives. */
  const shown = (s: SpecAttribute) => {
    const all = [...readings(s)].map((r) => {
      const { display, median, alsoStated, disputed, sources } = consensus(r);
      return JSON.stringify({ display, median, alsoStated, disputed, sources });
    });
    expect(new Set(all).size).toBe(1);
    return consensus(s);
  };

  it("shows one of them whatever the ids and the order, and lists the others", () => {
    const c = shown(range(said(87, "A/1"), said(52, "A/1")));
    expect(c).toMatchObject({ display: "87 km", sources: 1, disputed: false });
    expect(c.alsoStated).toEqual([{ source: "A", values: ["52 km"] }]);
    expect(alsoText(c)).toBe("also 52 km");
  });

  it("shows the value other sources state too", () => {
    const c = shown(range(said(87, "A/1"), said(52, "A/1"), said(52, "B/1")));
    expect(c).toMatchObject({ display: "52 km", sources: 2, disputed: false });
    expect(c.alsoStated).toEqual([{ source: "A", values: ["87 km"] }]);
  });

  it("shows the value most of the report's quotes state", () => {
    const twice = said(52, "A/1", { evidence: "from a UAV it flies 52 km" });
    expect(shown(range(said(87, "A/1"), said(52, "A/1"), twice)).display).toBe("52 km");
    // The same quote read twice is one quote.
    expect(shown(range(said(87, "A/1"), said(52, "A/1"), said(52, "A/1"))).display).toBe("87 km");
  });

  it("shows the lowest of a minimum", () => {
    const least = { ...range(said(5, "A/1"), said(20, "A/1")), semantic: "range.min" };
    expect(shown(least).display).toBe("5 km");
  });

  it("is still in dispute with a source that gives none of its values", () => {
    expect(shown(range(said(10, "A/1"), said(200, "A/1"), said(75, "B/1"))).disputed).toBe(true);
  });

  it("reads a figure and its conversion as one, in the rounder spelling", () => {
    const c = shown(range(said(100, "A/1"), said("62 miles", "A/1")));
    expect(c.display).toBe("100 km");
    expect(c.alsoStated).toBeUndefined();
    expect(alsoText(c)).toBe("");
  });

  it("keeps two figures of the same unit apart, however close", () => {
    const c = shown(range(said(995, "A/1"), said(1000, "A/1"), said("960,000 m", "A/1")));
    expect(c.display).toBe("1000 km");
    expect(c.alsoStated).toEqual([{ source: "A", values: ["960 km", "995 km"] }]);
  });

  it("writes another value's bound with its direction, and shows a number before it", () => {
    const c = shown(range(said(87, "A/1"), said("over 152 km", "A/1")));
    expect(c.display).toBe("87 km");
    expect(alsoText(c)).toBe("also ≥152 km");
  });

  it("shows a bound other sources state too, and is then in no dispute", () => {
    const c = shown(range(said(100, "A/1"), said("over 300 km", "A/1"), said(300, "B/1")));
    expect(c).toMatchObject({ disputed: false, sources: 2 });
    expect(alsoText(c)).toBe("also 100 km");
  });

  it("writes another value in the scale that suits it", () => {
    const endurance = {
      ...range(
        said("5 days", "A/1", { evidence: "stays up for 5 days" }),
        said("30 min", "A/1", { evidence: "30 min with a full load" }),
      ),
      key: "endurance",
      label: "Endurance",
      unit: "min",
      canonicalUnit: "min",
      semantic: "endurance.max",
    };
    const c = shown(endurance);
    expect(c.display).toBe("5 d");
    expect(alsoText(c)).toBe("also 30 min");
  });

  it("lists a price in another currency in that currency", () => {
    const price = {
      ...range(said("$20,000", "A/1"), said("€18,000", "A/1")),
      key: "unit_cost",
      label: "Unit cost",
      unit: "USD",
      canonicalUnit: "USD",
      semantic: "cost.unit",
    };
    const c = shown(price);
    expect(c.display).toBe("$20,000");
    expect(alsoText(c)).toBe("also €18,000");
  });

  it("keeps the bound where the bare number is the same words cut short", () => {
    const c = shown(range(said(1500, "A/1"), said("over 1500 km", "A/1")));
    expect(c.display).toBe("≥1500 km");
    expect(c.alsoStated).toBeUndefined();
  });

  it("counts the other values instead of listing them when they are many", () => {
    const c = shown(range(said(10, "A/1"), said(20, "A/1"), said(40, "A/1"), said(80, "A/1")));
    expect(c.display).toBe("80 km");
    expect(alsoText(c)).toBe("also 3 other values");
  });

  it("takes a worded attribute's agreement from each wording of a report", () => {
    const guidance = (...claims: SpecClaim[]): SpecAttribute => ({
      key: "guidance",
      label: "Guidance",
      discoveredBy: "ai",
      claims,
    });
    const c = shown(guidance(said("GPS", "A/1"), said("inertial, GPS", "A/1"), said("GPS", "B/1")));
    expect(c).toMatchObject({ display: "GPS", disputed: false });
  });
});

describe("which report speaks for an outlet", () => {
  const read = (day: number) => ({ date: `2026-12-${day}T00:00:00.000Z` });
  const old = said(100, "A/old", { ...read(24), publishedAt: "Tue, 01 Dec 2026 08:00:00 +0000" });
  const recent = said(150, "A/new", { ...read(20), publishedAt: "2026-12-18T08:00:00Z" });

  it("is the one published last, not the one read last", () => {
    for (const s of readings(range(old, recent))) expect(consensus(s).display).toBe("150 km");
  });

  it("dates a claim without a stamp by the same post's other claims", () => {
    const { publishedAt: _, ...moved } = said(150, "A/new", {
      ...recent,
      evidence: "150 km again",
    });
    for (const s of readings(range(old, recent, moved)))
      expect(consensus(s).display).toBe("150 km");
  });

  it("is the one read last where a publication date is missing", () => {
    const { publishedAt: _, ...undated } = recent;
    expect(consensus(range(old, undated)).display).toBe("100 km");
  });
});

describe("the day beside a claim", () => {
  const base = said(1, "A/1", { date: "2026-12-24T03:00:00.000Z" });

  it("is the publication, also in a feed's own spelling", () => {
    expect(claimDayText(base, "Wed, 02 Dec 2026 08:26:27 +0000")).toBe("2026-12-02");
    expect(claimDayText({ ...base, publishedAt: "2026-12-03T00:00:00Z" })).toBe("2026-12-03");
  });

  it("says so when it is only the day the catalogue got the figure", () => {
    expect(claimDayText(base)).toBe("read 2026-12-24");
    const { sourceId: _, ...entered } = base;
    expect(claimDayText(entered)).toBe("added 2026-12-24");
    expect(claimDayText({ ...entered, kept: { by: "analyst", at: "2026-12-25" } })).toBe(
      "labelled 2026-12-24",
    );
  });

  it("is empty for starting data", () => {
    expect(claimDayText({ ...base, date: "" })).toBe("");
  });
});

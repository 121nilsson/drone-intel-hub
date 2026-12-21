import { describe, expect, it } from "vitest";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { NewClaim } from "@/features/briefing/briefing-data";
import {
  claimFigure,
  claimsBySystem,
  newClaimsView,
  readableFigure,
  rowFigure,
} from "@/features/briefing/new-claims";

const DAY = "2026-12-10T08:00:00.000Z";

const drone = (id: string, name = id): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "US",
  operators: [],
  propulsion: "",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: DAY,
  updatedAt: DAY,
});

const claim = (value: number | string, over: Partial<SpecClaim> = {}): SpecClaim => ({
  value,
  raw: `${value} km`,
  sourceUnit: "km",
  sourceUnitBasis: "value_text",
  source: "Outlet A · https://a.example/1",
  date: DAY,
  ...over,
});

const spec = (key: string, label: string, unit: string, claims: SpecClaim[]): SpecAttribute => ({
  key,
  label,
  unit,
  claims,
  discoveredBy: "ai",
});

const nc = (d: Drone, s: SpecAttribute, c: SpecClaim, disputed = false): NewClaim => ({
  drone: d,
  spec: s,
  claim: c,
  disputed,
});

describe("the briefing's new spec claims", () => {
  it("shows a figure with its unit", () => {
    const s = spec("warhead_weight", "Warhead", "kg", []);
    const text = claimFigure(s, claim(450));
    expect(text).toContain("450");
    expect(text).toContain("kg");
  });

  it("collapses one figure reported several times for one system into one line with a count", () => {
    const d = drone("super-ice");
    const s = spec("warhead_weight", "Warhead", "kg", []);
    const view = newClaimsView([
      nc(d, s, claim(450, { source: "Outlet A · https://a.example/1" })),
      nc(d, s, claim("approximately 450", { source: "Outlet B · https://b.example/2" })),
      nc(
        d,
        s,
        claim(450, { source: "Outlet A · https://a.example/3", date: "2026-12-09T08:00:00.000Z" }),
      ),
    ]);
    expect(view.lines).toHaveLength(1);
    expect(view.lines[0]!.count).toBe(3);
    expect(view.lines[0]!.outlets).toEqual(["Outlet A", "Outlet B"]);
    expect(view.shown).toBe(3);
  });

  it("keeps different figures and different systems apart", () => {
    const s = spec("range_max", "Range", "km", []);
    const view = newClaimsView([
      nc(drone("a"), s, claim(100)),
      nc(drone("a"), s, claim(120)),
      nc(drone("b"), s, claim(100)),
    ]);
    expect(view.lines).toHaveLength(3);
  });

  it("leaves out counts of events and contract or money figures, and counts them", () => {
    const d = drone("geran");
    const view = newClaimsView([
      nc(d, spec("launch_volume", "Launch volume", "", []), claim(2800)),
      nc(d, spec("kill_count", "Kills", "", []), claim(12)),
      nc(d, spec("contract_value", "Contract value", "USD", []), claim(2_000_000_000)),
      nc(d, spec("range_max", "Range", "km", []), claim(900)),
    ]);
    expect(view.lines.map((l) => l.spec.key)).toEqual(["range_max"]);
    expect(view.leftOut).toEqual({ activity: 2, money: 1, rejected: 0 });
  });

  it("leaves out a claim the checks rejected, and counts it", () => {
    const d = drone("x");
    const s = spec("range_max", "Range", "km", []);
    const rejected = claim(9000, {
      verification: { state: "rejected", checks: [] } as unknown as NonNullable<
        SpecClaim["verification"]
      >,
    });
    const view = newClaimsView([nc(d, s, rejected), nc(d, s, claim(900))]);
    expect(view.lines).toHaveLength(1);
    expect(view.leftOut.rejected).toBe(1);
  });

  it("marks a figure no check confirmed as unconfirmed, and a confirmed one stands it up", () => {
    const d = drone("x");
    const s = spec("range_max", "Range", "km", []);
    const uncertain = claim(900, {
      verification: { state: "uncertain", checks: [] } as unknown as NonNullable<
        SpecClaim["verification"]
      >,
    });
    const verified = claim(900, {
      source: "Outlet B · https://b.example/1",
      verification: { state: "verified", checks: [] } as unknown as NonNullable<
        SpecClaim["verification"]
      >,
    });
    expect(newClaimsView([nc(d, s, uncertain)]).lines[0]!.unconfirmed).toBe(true);
    expect(newClaimsView([nc(d, s, uncertain), nc(d, s, verified)]).lines[0]!.unconfirmed).toBe(
      false,
    );
  });

  it("carries the dispute and orders newest first", () => {
    const s = spec("range_max", "Range", "km", []);
    const view = newClaimsView([
      nc(drone("old"), s, claim(1, { date: "2026-12-05T00:00:00.000Z" })),
      nc(drone("new"), s, claim(2, { date: "2026-12-11T00:00:00.000Z" }), true),
    ]);
    expect(view.lines.map((l) => l.drone.id)).toEqual(["new", "old"]);
    expect(view.lines[0]!.disputed).toBe(true);
  });
});

describe("the briefing's claims by system", () => {
  const s = spec("range_max", "Range", "km", []);
  const uncertain = { state: "uncertain", checks: [] } as unknown as NonNullable<
    SpecClaim["verification"]
  >;

  it("puts the figures of one attribute in one row and keeps each figure's standing", () => {
    const d = drone("a");
    const [system] = claimsBySystem(
      newClaimsView([
        nc(d, s, claim(900), true),
        nc(d, s, claim(1200, { source: "Outlet B · x", verification: uncertain }), true),
        nc(d, spec("payload_max", "Payload", "kg", []), claim(50, { sourceUnit: "kg" })),
      ]).lines,
    );
    expect(system!.outlets).toEqual(["Outlet A", "Outlet B"]);
    expect(system!.rows).toHaveLength(2);
    const range = system!.rows[0]!;
    expect(range).toMatchObject({ unconfirmed: "some", disputed: true, count: 2 });
    expect(range.lines.map((l) => l.unconfirmed)).toEqual([false, true]);
  });

  it("never merges figures into a span, which would read as a reported range", () => {
    const d = drone("a");
    const row = (...v: number[]) =>
      rowFigure(claimsBySystem(newClaimsView(v.map((x) => nc(d, s, claim(x)))).lines)[0]!.rows[0]!);
    expect(row(900, 1200)).toMatch(/^900 km · 1,200 km$/);
    expect(row(900, 1200, 1500)).toBe("900 km +2");
    // Two figures that read the same once rounded are one figure in the cell.
    const lines = newClaimsView([1407.6, 1408].map((v) => nc(d, s, claim(v)))).lines;
    const shown = lines.map((l) => ({ ...l, converted: true }));
    expect(rowFigure(claimsBySystem(shown)[0]!.rows[0]!)).toBe("1,408 km");
  });

  it("rounds a converted figure in the thousands and leaves other text alone", () => {
    expect(readableFigure("9207.93 kg", true)).toBe("9,208 kg");
    expect(readableFigure("15.03 m", true)).toBe("15.03 m");
    expect(readableFigure("2027", true)).toBe("2027");
    expect(readableFigure("1000–1500 km", true)).toBe("1000–1500 km");
    expect(readableFigure("29,000-pound thrust class", true)).toBe("29,000-pound thrust class");
    // Stated in this unit by the report: its decimals are the report's own.
    expect(readableFigure("1575.42 MHz", false)).toBe("1,575.42 MHz");
  });

  it("leads with a confirmed figure when a newer one is unconfirmed", () => {
    const d = drone("a");
    const [system] = claimsBySystem(
      newClaimsView([
        nc(d, s, claim(1500, { verification: uncertain, date: "2026-12-12T08:00:00.000Z" })),
        nc(d, s, claim(1200, { verification: uncertain, date: "2026-12-11T08:00:00.000Z" })),
        nc(d, s, claim(900)),
      ]).lines,
    );
    expect(rowFigure(system!.rows[0]!)).toBe("900 km +2");
  });

  it("keeps attributes apart that only their labels make alike", () => {
    const d = drone("a");
    const [system] = claimsBySystem(
      newClaimsView([
        nc(d, spec("speed_loaded", "Cruise speed (loaded)", "km/h", []), claim(150)),
        nc(d, spec("speed_clean", "Cruise speed (clean)", "km/h", []), claim(180)),
      ]).lines,
    );
    expect(system!.rows.map((r) => r.spec.label)).toHaveLength(2);
  });
});

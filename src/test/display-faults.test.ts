import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { allSpecKeys } from "@/entities/drone/spec-engine";
import { buildBriefing } from "@/features/briefing/briefing-data";
import { cardFigures } from "@/features/catalog/card-figures";
import { linkedSystems, systemsById } from "@/features/dispatches/linked-systems";
import { yieldBySourceOf, yieldFromCounts } from "@/features/sources/sources-yield";
import { computeRelatedIntel } from "@/shared/ui/intel-graph/intel-graph.service";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const RECENT = "2026-12-19T08:00:00.000Z";

const claim = (value: SpecClaim["value"], over: Partial<SpecClaim> = {}): SpecClaim => ({
  value,
  ...(typeof value === "number"
    ? { raw: `${value} km`, sourceUnit: "km", sourceUnitBasis: "value_text" as const }
    : {}),
  source: "Outlet A · https://a.example/1",
  date: RECENT,
  ...over,
});
const verdict = (state: "verified" | "uncertain" | "rejected") => ({
  verification: { state, checks: [] } as unknown as NonNullable<SpecClaim["verification"]>,
});
const range = (...claims: SpecClaim[]): SpecAttribute => ({
  key: "range_max",
  label: "Range",
  unit: "km",
  discoveredBy: "ai",
  claims,
});
const drone = (id: string, over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name: id.toUpperCase(),
    aliases: [],
    domain: "Air",
    origin: "UA",
    operators: [],
    summary: "",
    rf: [],
    components: [],
    specs: [],
    evolution: [],
    counterpartIds: [],
    updatedAt: RECENT,
    ...over,
  }) as Drone;

describe("range across systems", () => {
  const key = (drones: Drone[]) => allSpecKeys(drones).find((k) => k.key === "range_max")!;

  it("runs from the lowest system's figure to the highest, with the middle one", () => {
    const k = key([
      drone("a", { specs: [range(claim(2))] }),
      drone("b", { specs: [range(claim(120))] }),
      drone("c", { specs: [range(claim(2000))] }),
    ]);
    expect(k.value).toBe("2 km to 2000 km");
    expect(k.span).toMatchObject({ min: 2, median: 120, max: 2000, systems: 3 });
  });

  it("counts a system once, however often it was reported", () => {
    const often = Array.from({ length: 9 }, (_, i) =>
      claim(2000, { source: `Outlet ${i} · https://o${i}.example/1` }),
    );
    const k = key([
      drone("a", { specs: [range(claim(10))] }),
      drone("b", { specs: [range(claim(20))] }),
      drone("c", { specs: [range(...often)] }),
    ]);
    expect(k.span!.median).toBe(20);
  });

  it("leaves a rejected claim out and says how many figures are confirmed", () => {
    const k = key([
      drone("a", { specs: [range(claim(10, verdict("verified")))] }),
      drone("b", { specs: [range(claim(20, verdict("uncertain")))] }),
      drone("c", {
        specs: [range(claim(30, verdict("verified")), claim(90_000, verdict("rejected")))],
      }),
    ]);
    expect(k.span).toMatchObject({ max: 30, systems: 3, confirmed: 2 });
  });

  const attribute = (key: string, value: string, over: Partial<SpecAttribute> = {}) => ({
    key,
    label: key,
    discoveredBy: "ai" as const,
    claims: [claim(value)],
    ...over,
  });

  it("writes a range in the unit it is measured in", () => {
    const [k] = allSpecKeys([
      drone("a", { specs: [attribute("engine_thrust", "5-7 kN", { unit: "kN" })] }),
    ]);
    expect(k!.value).toBe("6000 N");
  });

  it("reads each system in its own unit", () => {
    const own = (id: string, value: string, unit: string) =>
      drone(id, { specs: [attribute("load", value, { unit })] });
    const [k] = allSpecKeys([
      own("a", "300 km", "km"),
      own("b", "20 kg", "kg"),
      own("c", "40 kg", "kg"),
    ]);
    expect(k!.value).toBe("20 kg to 40 kg");
    expect(k!.span).toMatchObject({ min: 20, max: 40, systems: 2 });
  });

  it("puts the median between two systems, not on the higher one", () => {
    const k = key([
      drone("a", { specs: [range(claim(15))] }),
      drone("b", { specs: [range(claim(900))] }),
    ]);
    expect(k.span!.text.median).toBe("457.5 km");
  });

  it("counts a system with two rows of one key as one system", () => {
    const k = key([
      drone("a", { specs: [range(claim(100)), { ...range(claim(700)), scope: "operational" }] }),
      drone("b", { specs: [range(claim(300))] }),
    ]);
    expect(k.count).toBe(2);
    expect(k.span).toMatchObject({ min: 100, max: 300, systems: 2 });
  });

  it("does not call a figure nothing has checked confirmed", () => {
    expect(key([drone("a", { specs: [range(claim(100))] })]).span!.confirmed).toBe(0);
  });

  it("says how many values a text attribute holds instead of picking one", () => {
    const guidance = (value: string): SpecAttribute => ({
      key: "guidance",
      label: "Guidance",
      discoveredBy: "ai",
      claims: [claim(value)],
    });
    const of = (...values: string[]) =>
      allSpecKeys(values.map((v, i) => drone(`d${i}`, { specs: [guidance(v)] })))[0]!;
    expect(of("inertial", "optical").value).toBe("2 different values");
    expect(of("inertial", "inertial").value).toBe("inertial");
    expect(of("inertial").span).toBeUndefined();
  });
});

describe("figures on a catalogue card", () => {
  it("carry their sources and standing, as in the list", () => {
    expect(cardFigures(drone("a", { specs: [range(claim(2000, verdict("uncertain")))] }))).toEqual([
      { figure: "Range 2,000 km", state: "1 source · unconfirmed" },
    ]);
    expect(cardFigures(drone("a", { specs: [range(claim(450, verdict("verified")))] }))).toEqual([
      { figure: "Range 450 km", state: "1 source" },
    ]);
  });
});

describe("briefing summary context", () => {
  it("leaves out what the checks rejected and marks what they could not settle", () => {
    const { context } = buildBriefing(
      [
        drone("a", { specs: [range(claim(9999, verdict("rejected")))] }),
        drone("b", { specs: [range(claim(450, verdict("uncertain")))] }),
        drone("c", { specs: [range(claim(300, verdict("verified")))] }),
      ],
      [],
      NOW,
    );
    expect(context).not.toContain("9999");
    expect(context).toMatch(/B Range: 450 km \(Outlet A\) - unconfirmed/);
    expect(context).toMatch(/C Range: 300 km \(Outlet A\)[;.]/);
  });
});

describe("systems a post is linked to", () => {
  const byId = systemsById([
    drone("mh-60r-fc6b", { name: "MH-60R" }),
    drone("romeo-1a2b", { name: "Romeo", mergedInto: "mh-60r-fc6b" }),
  ]);

  it("names the system, never its internal id", () => {
    expect(linkedSystems(["mh-60r-fc6b"], byId)).toEqual([{ id: "mh-60r-fc6b", name: "MH-60R" }]);
  });

  it("follows a merge and shows the system once", () => {
    expect(linkedSystems(["romeo-1a2b", "mh-60r-fc6b"], byId)).toEqual([
      { id: "mh-60r-fc6b", name: "MH-60R" },
    ]);
  });

  it("leaves out an id the catalogue no longer holds", () => {
    expect(linkedSystems(["gone-0000"], byId)).toEqual([]);
    expect(linkedSystems(undefined, byId)).toEqual([]);
  });
});

describe("source yield", () => {
  it("reads the archive's counts the way it reads the posts themselves", () => {
    const post = (sourceId: string, status: string, outcome?: string) =>
      ({
        sourceId,
        status,
        createdAt: "2026-12-20T08:00:00.000Z",
        ...(outcome ? { outcome } : {}),
      }) as unknown as RawDispatch;
    const day = { lastAt: "2026-12-20T08:00:00.000Z" };
    const counted = yieldFromCounts([
      { sourceId: "s1", status: "processed", posts: 2, queued: 1, recent: 2, ...day },
      { sourceId: "s1", status: "pending", posts: 1, queued: 0, recent: 1, ...day },
      { sourceId: "s2", status: "irrelevant", posts: 1, queued: 0, recent: 1, ...day },
    ]);
    expect(counted).toEqual(
      yieldBySourceOf(
        [
          post("s1", "processed", "queued"),
          post("s1", "processed"),
          post("s1", "pending"),
          post("s2", "irrelevant"),
        ],
        Date.parse("2026-12-23T08:00:00Z"),
      ),
    );
    expect(counted.get("s1")).toMatchObject({ stored: 3, analysed: 2, queued: 1, waiting: 1 });
  });
});

describe("frequency overlap", () => {
  const link = (from: number, to: number) => ({
    band: "UHF",
    role: "control",
    freqMHz: [from, to] as [number, number],
  });
  const overlap = (a: [number, number], b: [number, number]) => {
    const source = drone("a", { rf: [link(...a)] as Drone["rf"] });
    const target = drone("b", { rf: [link(...b)] as Drone["rf"] });
    return computeRelatedIntel("a", [source, target], [], []).edges.find(
      (e) => e.type === "rf-overlap",
    )!;
  };

  it("is whole, not NaN, where a link is given as one frequency", () => {
    const e = overlap([915, 915], [915, 915]);
    expect(e.strength).toBe(1);
    expect(e.evidence[0]).toContain("915 MHz (100% overlap)");
    expect(overlap([915, 915], [900, 930]).strength).toBe(1);
  });

  it("is still the share of the narrower band elsewhere", () => {
    expect(overlap([900, 930], [915, 945]).strength).toBeCloseTo(0.5);
  });
});

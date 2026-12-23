import { describe, expect, it } from "vitest";
import { headlineFigure, headlineKind } from "@/entities/drone/headline-figure";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";

const AT = "2026-12-01T00:00:00.000Z";

const claim = (value: number, source = "A · https://a.example", over: Partial<SpecClaim> = {}) =>
  ({
    value,
    raw: String(value),
    sourceUnit: "km",
    sourceUnitBasis: "value_text",
    source,
    date: AT,
    ...over,
  }) as SpecClaim;

const spec = (
  key: string,
  semantic: string,
  unit: string,
  claims: SpecClaim[],
  label = key,
): SpecAttribute => ({
  key,
  label,
  semantic,
  unit,
  canonicalUnit: unit,
  claims,
  discoveredBy: "ai",
});

const drone = (over: Partial<Drone> = {}): Drone => ({
  id: "d",
  name: "d",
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
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

describe("the kind of system a headline figure is chosen for", () => {
  it("reads counter-UAS scope or an effector class as an effector, ground and sea as a vehicle", () => {
    expect(headlineKind(drone({ scope: "counter_uas" }))).toBe("effector");
    expect(headlineKind(drone({ systemClass: "effector" }))).toBe("effector");
    expect(headlineKind(drone({ domain: "Sea" }))).toBe("vehicle");
    expect(headlineKind(drone({ systemClass: "payload_ew" }))).toBe("component");
    expect(headlineKind(drone())).toBe("airframe");
  });
});

describe("headline figure", () => {
  const range = spec("range_max", "range.max", "km", [claim(900)]);
  const speed = spec("speed_max", "speed.max", "km/h", [claim(180)]);
  const engage = spec("engagement_range", "range.engagement", "km", [claim(40)]);
  const warhead = spec("warhead", "payload.warhead", "kg", [claim(50)]);

  it("gives an airframe its range before its speed", () => {
    const h = headlineFigure(drone({ specs: [speed, range] }));
    expect(h?.semantic).toBe("range.max");
    expect(h?.display).toContain("900");
  });

  it("gives an effector its engagement range first", () => {
    const h = headlineFigure(drone({ scope: "counter_uas", specs: [range, engage] }));
    expect(h?.semantic).toBe("range.engagement");
  });

  it("falls back down the order to what the entry has", () => {
    expect(headlineFigure(drone({ specs: [warhead] }))?.semantic).toBe("payload.warhead");
    expect(headlineFigure(drone({ specs: [] }))).toBeUndefined();
  });

  it("never picks a contract value, a count of events or a bare word", () => {
    const contract = spec("contract_value", "cost.contract", "USD", [claim(2e9)]);
    const launches = spec("launch_volume", "range.max", "", [claim(2800)]);
    const word = spec("range_max", "range.max", "", [
      { value: "long-range", source: "A", date: AT } as SpecClaim,
    ]);
    expect(headlineFigure(drone({ specs: [contract, launches, word] }))).toBeUndefined();
    expect(headlineFigure(drone({ specs: [word, speed] }))?.semantic).toBe("speed.max");
  });

  it("says nothing rather than lead with a measure that does not say what the system can do", () => {
    const fuel = spec("fuel", "capacity.fuel", "l", [claim(8300)]);
    expect(headlineFigure(drone({ specs: [fuel] }))).toBeUndefined();
  });

  it("states how firmly the figure stands: sources, unconfirmed, disputed", () => {
    const two = spec("range_max", "range.max", "km", [
      claim(900, "A · https://a.example"),
      claim(910, "B · https://b.example"),
    ]);
    expect(headlineFigure(drone({ specs: [two] }))?.sources).toBe(2);
    const uncertain = spec("range_max", "range.max", "km", [
      claim(900, "A · https://a.example", {
        verification: { state: "uncertain", checks: [] } as unknown as NonNullable<
          SpecClaim["verification"]
        >,
      }),
    ]);
    const h = headlineFigure(drone({ specs: [uncertain] }));
    expect(h?.unconfirmed).toBe(true);
    expect(headlineFigure(drone({ specs: [range] }))?.unconfirmed).toBe(false);
  });
});

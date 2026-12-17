import { describe, expect, it } from "vitest";
import { detectCorrection, plausibleBounds } from "@/entities/drone/auto-correction";
import { canonicalUnitForSemantic } from "@/entities/normalization/semantic";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { boundsCheck } from "@/entities/drone/verification-measure";
import { normalizeQuantity } from "@/entities/normalization/units";

const at = "2026-01-01T00:00:00.000Z";

const attribute = (semantic: string, unit: string, value: string): SpecAttribute => {
  const normalized = normalizeQuantity(value, { semantic });
  const claim: SpecClaim = {
    value,
    raw: value,
    source: "Outlet · https://o",
    date: at,
    ...(normalized ? { normalized } : {}),
  };
  return { key: semantic, label: semantic, semantic, unit, discoveredBy: "ai", claims: [claim] };
};

const verdict = (semantic: string, unit: string, value: string) => {
  const spec = attribute(semantic, unit, value);
  return boundsCheck(spec, spec.claims[0]!, at).verdict;
};

describe("plausibility bounds beyond flight figures", () => {
  it("are stated in the unit each attribute is measured in", () => {
    for (const semantic of [
      "dimension.length",
      "dimension.wingspan",
      "dimension.caliber",
      "range.engagement",
      "range.detection",
      "altitude.target_max",
      "speed.target_max",
      "power.laser",
    ])
      expect(plausibleBounds(semantic)?.unit).toBe(canonicalUnitForSemantic(semantic));
  });

  it("let the catalogue's real extremes through", () => {
    expect(verdict("dimension.length", "m", "80 m")).toBe("pass"); // MEC 80
    expect(verdict("dimension.height", "m", "0.068 m")).toBe("pass"); // a palm-sized UAV
    expect(verdict("dimension.caliber", "mm", "324 mm")).toBe("pass"); // a lightweight torpedo
    expect(verdict("range.engagement", "km", "10 m")).toBe("pass"); // a net gun
    expect(verdict("range.detection", "km", "2500 km")).toBe("pass"); // an early-warning radar
    expect(verdict("altitude.target_max", "km", "150 km")).toBe("pass"); // THAAD
    expect(verdict("power.laser", "W", "500 kW")).toBe("pass");
  });

  it("catch a length read a thousand times too long", () => {
    // "1.135 m" is read as 1 135 m: the dot looks like a thousands separator. The figure is the
    // one the wording gives, so it is flagged, not rewritten as a slipped unit.
    expect(verdict("dimension.length", "m", "1.135 m")).toBe("fail");
    const spec = attribute("dimension.length", "m", "1.135 m");
    expect(detectCorrection(spec, 0, at)?.kind).toBe("implausible");
  });

  it("propose the slip back for a bare figure with nothing else to go by", () => {
    const spec = attribute("dimension.caliber", "mm", "70 m");
    const { raw: _raw, ...bare } = spec.claims[0]!;
    const fix = detectCorrection({ ...spec, claims: [bare] }, 0, at);
    expect(fix?.kind).toBe("unit");
    expect(fix?.value).toBe(70);
  });

  it("catch a calibre given in metres", () => {
    expect(verdict("dimension.caliber", "mm", "70 m")).toBe("fail");
  });
});

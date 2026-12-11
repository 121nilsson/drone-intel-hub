import { describe, expect, it } from "vitest";
import type { SpecClaim } from "@/entities/drone/types";
import {
  claimInterest,
  profileOfClaim,
  sourceInterest,
  sourceProfiles,
} from "@/entities/source/source-interest";
import type { MonitoredSource } from "@/entities/source/types";

const src = (over: Partial<MonitoredSource> & { id: string; name: string }): MonitoredSource => ({
  platform: "Web",
  handle: "https://example.com",
  domain: "Air",
  notes: "",
  ...over,
});

const sources = [
  src({ id: "baykar", name: "Baykar Tech", kind: "manufacturer", alignment: "TR" }),
  src({ id: "ukr", name: "Militarnyi", kind: "media", alignment: "UA" }),
  src({ id: "bc", name: "Bellingcat", kind: "analyst", alignment: "independent" }),
  src({ id: "plain", name: "Plain Outlet" }),
];
const profiles = sourceProfiles(sources);
const claim = (over: Partial<SpecClaim>): SpecClaim => ({
  value: 1,
  source: "x",
  date: "2026-01-01T00:00:00.000Z",
  ...over,
});
const tb2 = { origin: "TR", manufacturer: "Baykar" };
const geran = { origin: "RU", manufacturer: "Alabuga" };

describe("sourceInterest", () => {
  it("makes a manufacturer's figure about its own system own-side", () => {
    expect(sourceInterest(sources[0], tb2)).toBe("own_side");
    // By name alone, whatever country the source or the entry gives.
    expect(sourceInterest({ ...sources[0]!, alignment: undefined }, { ...tb2, origin: "??" })).toBe(
      "own_side",
    );
  });

  it("makes a UA outlet about a RU system third-party, and about a UA system own-side", () => {
    expect(sourceInterest(sources[1], geran)).toBe("third_party");
    expect(sourceInterest(sources[1], { origin: "UA" })).toBe("own_side");
    expect(sourceInterest(sources[2], geran)).toBe("third_party");
  });

  it("reads an unset alignment as unknown, never as independent", () => {
    expect(sourceInterest(sources[3], geran)).toBe("unknown");
    expect(sourceInterest(src({ id: "m", name: "Some Maker", kind: "manufacturer" }), geran)).toBe(
      "unknown",
    );
  });

  it("has no side to be third-party to when the origin is unknown", () => {
    expect(sourceInterest(sources[1], { origin: "??" })).toBe("unknown");
  });

  it("does not match another company's name to the manufacturer", () => {
    expect(sourceInterest(sources[0], { origin: "UA", manufacturer: "Baker Industries" })).toBe(
      "third_party",
    );
  });
});

describe("claimInterest", () => {
  it("finds the source through the dispatch id, then the outlet", () => {
    expect(profileOfClaim(claim({ sourceId: "ukr|123", source: "Whatever" }), profiles)?.name).toBe(
      "Militarnyi",
    );
    expect(
      profileOfClaim(claim({ sourceId: "gone|1", source: "Bellingcat · https://x" }), profiles)
        ?.name,
    ).toBe("Bellingcat");
  });

  it("gives reference, seed and analyst claims no profile", () => {
    for (const c of [
      claim({ source: "Analyst" }),
      claim({ source: "Wikipedia · https://en.wikipedia.org/x" }),
      claim({ source: "Militarnyi" }),
    ])
      expect(claimInterest(c, profiles, geran)).toBe("unknown");
  });

  it("reads a dispatched claim through its source", () => {
    expect(
      claimInterest(claim({ sourceId: "baykar|9", source: "Baykar Tech" }), profiles, tb2),
    ).toBe("own_side");
  });
});

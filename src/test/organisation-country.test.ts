import { describe, expect, it } from "vitest";
import {
  organisationBasis,
  organisationIndex,
  usableOrganisationName,
} from "@/entities/drone/organisation-country";
import { organizationKey, type Drone } from "@/entities/drone/types";

const AT = "2026-12-01T00:00:00.000Z";
const drone = (id: string, manufacturer: string | undefined, origin: string, over = {}): Drone =>
  ({
    id,
    name: id.toUpperCase(),
    aliases: [],
    domain: "Air",
    origin,
    manufacturer,
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  }) as Drone;
const KEY = organizationKey("Acme Defence");
const fleet = (origins: string[]) => origins.map((o, i) => drone(`s${i}`, "Acme Defence", o));

describe("an organisation's country", () => {
  it("is the country a report stated on a link, before anything read from systems", () => {
    const link = {
      organizationId: KEY,
      name: "Acme Defence",
      role: "supplier" as const,
      country: "IL",
    };
    const drones = [
      ...fleet(["US", "US", "US"]),
      drone("x", undefined, "FR", { organizationLinks: [link] }),
    ];
    expect(organisationIndex(drones).country(KEY)).toMatchObject({
      country: "IL",
      basis: "stated",
    });
  });

  it("is read from its systems at the bar: at least 3 with an origin, 80% agreeing", () => {
    const c = organisationIndex(fleet(["US", "US", "US", "US", "GB"])).country(KEY);
    expect(c).toMatchObject({ country: "US", basis: "systems", agree: 4, of: 5 });
    expect(organisationBasis(c!)).toBe("from 4 of 5 systems");
  });

  it("is none just under the bar", () => {
    // 3 of 4 is 75%, and two systems are too few however much they agree.
    expect(organisationIndex(fleet(["US", "US", "US", "GB"])).country(KEY)).toBeUndefined();
    expect(organisationIndex(fleet(["US", "US"])).country(KEY)).toBeUndefined();
  });

  it("is none when the systems disagree, and counts no unknown origin", () => {
    expect(organisationIndex(fleet(["US", "GB", "DE", "FR"])).country(KEY)).toBeUndefined();
    expect(organisationIndex(fleet(["US", "US", "??", "??"])).country(KEY)).toBeUndefined();
  });

  it("never counts the entry being judged as evidence for its own manufacturer", () => {
    const idx = organisationIndex(fleet(["US", "US", "US"]));
    expect(idx.country(KEY)?.agree).toBe(3);
    expect(idx.country(KEY, { exclude: "s0" })).toBeUndefined();
  });

  it("counts no system whose origin was itself read from a manufacturer", () => {
    const derived = {
      originAuto: {
        at: AT,
        previous: "??",
        origin: "US",
        reports: 0,
        sources: [],
        basis: { manufacturer: "Acme Defence", systems: [], of: 3 },
      },
    };
    const drones = [...fleet(["US", "US"]), drone("d", "Acme Defence", "US", derived)];
    expect(organisationIndex(drones).country(KEY)).toBeUndefined();
  });

  it("is not read from a name that is several companies or none", () => {
    for (const n of ["Unknown", "Rafael / Raytheon", "A and B", "Unidentified Belarusian maker"])
      expect(usableOrganisationName(n)).toBe(false);
    expect(usableOrganisationName("General Atomics Aeronautical Systems, Inc.")).toBe(true);
  });
});

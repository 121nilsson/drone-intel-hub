import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { whatItIs } from "@/entities/drone/what-it-is";

const d = (over: Partial<Drone>) =>
  ({ domain: "Air", scope: "unmanned", operators: [], ...over }) as Drone;

describe("what an entry is, in a sentence", () => {
  it("says the kind, the maker and who reports name as users", () => {
    expect(whatItIs(d({ manufacturer: "Fire Point", operators: ["UA"] }))).toBe(
      "Unmanned aircraft made by Fire Point. Reports name Ukraine as user.",
    );
  });

  it("says a user is not reported and names no maker it does not have", () => {
    expect(whatItIs(d({ manufacturer: "Unknown" }))).toBe("Unmanned aircraft. No user reported.");
  });

  it("reads a country in the maker's place as where it is made", () => {
    expect(whatItIs(d({ manufacturer: "Iran", operators: ["RU", "IR"] }))).toBe(
      "Unmanned aircraft made in Iran. Reports name Russia and Iran as users.",
    );
  });

  it("splits a list of makers and counts the users it does not name", () => {
    const text = whatItIs(
      d({
        systemClass: "family",
        manufacturer: "Airbus; Kratos",
        operators: ["US", "DE", "FR", "GB", "PL"],
      }),
    );
    expect(text).toBe(
      "Family of unmanned aircraft made by Airbus and Kratos. Reports name United States, Germany, France and 2 more as users.",
    );
  });

  it("does not call an entry outside the drone scope a drone", () => {
    expect(whatItIs(d({ scope: "other", domain: "Land" }))).toMatch(
      /^Ground system, not a drone\./,
    );
    expect(whatItIs(d({ scope: "counter_uas" }))).toMatch(/^Counter-drone system\./);
  });
});

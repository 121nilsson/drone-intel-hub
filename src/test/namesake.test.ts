import { describe, expect, it } from "vitest";
import { claimGrade } from "@/entities/drone/claim-review";
import type { Drone, OrganizationLink, SpecClaim } from "@/entities/drone/types";
import { claimReason } from "@/entities/drone/unconfirmed-reason";
import { verifyClaim } from "@/entities/drone/verification";
import { namesakeIn, otherMediumIn } from "@/entities/drone/verification-namesake";
import { AT, claim, drone, spec } from "./verifier-rule-cases";

/** A post about another system that only shares the name of the one it is filed under. */

const madeBy = (
  name: string,
  role: OrganizationLink["role"] = "manufacturer",
): OrganizationLink => ({
  organizationId: name.toLowerCase(),
  name,
  role,
});
const entry = (
  name: string,
  manufacturer: string | undefined,
  links: string[] = [],
  over: Partial<Drone> = {},
): Drone => ({
  ...drone(name.toLowerCase().replace(/\W+/g, "-"), name),
  ...(manufacturer ? { manufacturer } : {}),
  organizationLinks: links.map((l) => madeBy(l)),
  ...over,
});

// As the merge leaves them: the namesake's maker is linked to the entry by the very post in doubt.
const striker = entry("STRIKER", "XTEND AI Robotics, Inc.", [
  "XTEND AI Robotics, Inc.",
  "FlyFocus",
]);
const orca = entry("Orca", "Boeing", ["Boeing", "CiS"]);
const ray = entry("RAY", "NEWT21", ["NEWT21", "Ray Systems"]);
const taurus = entry("Taurus", "MBDA", ["MBDA", "Taurus Systems GmbH"], { scope: "other" });
const chaparral = entry("Chaparral", "Elroy Air");
const patriot = entry("Patriot", "Lockheed Martin", ["Raytheon"]);
const catalog: Drone[] = [
  striker,
  orca,
  ray,
  taurus,
  chaparral,
  patriot,
  entry("Javelin", "Lockheed Martin", ["Raytheon"]),
  entry("Lionfish", "HII", ["Leonardo"]),
  entry("Raptor", "Canadensys Aerospace", ["Vantor"]),
  entry("Halo", "Archer Aviation", ["Kelluu"]),
  entry("Coyote", "RTX", ["Raytheon (now part of RTX)"]),
  entry("Filin", "АО «НПО «Молния»", ["JSC NPO Molniya"]),
  entry("Spys", "WIY Drones", ["Quantum Wiy Industries"]),
  entry("AH-64E", "Boeing", ["Anduril UK"]),
  entry("Sivalka", "Українська бронетехніка", ["Brave1 defense technology cluster"]),
  entry("Molnia", undefined, ["Leonardo"]),
  entry("Anthem", "Covenant", [], { scope: "other" }),
  entry("Apache", "Boeing", ["Anduril UK"], { scope: "other", aliases: ["AH-64E"] }),
  entry("Geran", "Izhevsk", ["Алабуга"], { aliases: ["Shahed", "Шахед"] }),
  entry("Furia", "United Unmanned Systems (UUS)", ["Anduril"], { aliases: ["Fury"] }),
  entry("AMRAAM", "RTX", ["Raytheon"]),
  entry("YFQ-42A", "General Atomics"),
  entry("Skynex", "Rheinmetall"),
  entry("Gripen", "Saab"),
  entry("Naval missile", "Kongsberg"),
  entry("Altius", "Auterion"),
  entry("Vectorcopter", "Quantum Systems"),
  entry("Sting", "Wild Hornets", ["Дикі Шершні"]),
  entry("Bullet", "Генерал Черешня", ["General Cherry"]),
  entry("Sapsan", "Южмаш", ["Pivdenne Design Bureau"]),
  entry("Banderol", "Kronstadt", ["Кронштадт"]),
  entry("Neptune", "Luch Design Bureau"),
  entry("Pantsir", "KBP", []),
  entry("Spectre", "Kronos Aerospace", ["Saildrone"], { domain: "Air" }),
  // A maker named like a system says nothing beside a name, so only the medium tells these apart.
  entry("Saildrone", "Saildrone", [], { domain: "Sea" }),
  entry("Protector", "Kongsberg", [], { domain: "Land" }),
  entry("Seagull", "Elbit", [], { domain: "Sea" }),
  entry("Phantom", undefined, [], { domain: "Air" }),
  entry("Shrike", "Skyfall", [], { domain: "Air" }),
  entry("Kestrel", "Baykar", [], { domain: "Sea" }),
  entry("Halo", "L3Harris", [], { domain: "Land" }),
  entry("Canopy", "MyDefence", [], { domain: "Land", scope: "counter_uas" }),
];
const by = (name: string) => catalog.find((d) => d.name === name)!;
const why = (name: string, text: string) => namesakeIn(by(name), text, catalog);

describe("a post about a namesake", () => {
  it.each([
    ["STRIKER", "Польський далекобійний БПЛА Striker від компанії FlyFocus пройшов випробування."],
    ["STRIKER", "The Striker drone, developed by the Polish company FlyFocus, flies 900 km."],
    ["Orca", "CiS, a leading developer of drones, has delivered its ORKA. ORKA flies for 75 min."],
    ["Lionfish", "Due torrette Leonardo Lionfish da 30 mm."],
    ["Lionfish", "Leonardo's new Lionfish turret fires 30 mm rounds."],
    ["Raptor", "Vantor built its Raptor technology for drones without GPS."],
    ["Halo", "Kelluu will present HALO at the exhibition."],
    ["Furia", "The Air Force directed Anduril's YFQ-44A Fury through tests."],
  ])("ties %s to another maker: %s", (name, text) => {
    expect(why(name, text)).toMatch(/^the post is about .+'s .+, and this entry is .+'s$/);
  });

  it("has the name only inside a longer one", () => {
    expect(
      why("RAY", "Ray Systems’ RayDrive stays at sea for 30 days, Ray Systems said."),
    ).toContain("Ray Systems");
    expect(why("Chaparral", "The RIM-72C Sea Chaparral has a range of 5 km.")).toContain(
      "Sea Chaparral",
    );
  });

  it("calls a drone what the catalogue has found to be none", () => {
    expect(
      why("Taurus", "Випробування вантажного безпілотника FP-985 Taurus, що несе 2 т."),
    ).toContain("a drone");
    expect(why("Taurus", "The Taurus missile and a drone Taurus were shown.")).toBeUndefined();
  });
});

describe("a post that calls the name a craft of another medium", () => {
  it.each([
    ["Spectre", "Saildrone unveiled a 52-meter uncrewed surface vessel called Spectre this year."],
    ["Spectre", "The new vessel, called Spectre, is designed to track submarines."],
    ["Spectre", "Design of Saildrone Spectre medium USV for kinetic missions announced"],
    ["Spectre", "The Spectre ships of the new version are five times as long."],
    ["Spectre", "Spectre is a 52-metre unmanned vessel."],
    ["Spectre", "Saildrone Spectre, a 52-metre uncrewed vessel, will sail in 2027."],
    ["Spectre", "Spectre is the largest USV built by Saildrone."],
    ["Spectre", "A vessel called Spectre that will hunt submarines with patrol aircraft."],
    ["Protector", "новий британський БПЛА Protector RG1 вперше слідкував за кораблем"],
    ["Protector", "The aircraft, designated Protector RG1, forms part of the fleet."],
  ])("%s: %s", (name, text) => {
    expect(why(name, text)).toMatch(/^the post calls .+ a craft .+, and this entry is .+'s, .+$/);
    expect(otherMediumIn(by(name), text, catalog)).toBe(why(name, text));
  });

  it.each([
    [
      "its own maker is named",
      "Spectre",
      "Kronos Aerospace flew Spectre at a vessel. USV Spectre.",
    ],
    ["it is also called a craft of its own medium", "Spectre", "UAV Spectre hit the USV Spectre."],
    ["the vessel is what it hit", "Spectre", "The vessel was hit by Spectre. Spectre sank a ship."],
    ["a full stop stands between", "Spectre", "It struck the vessel. Spectre flies 1,000 km."],
    ["a comma stands between", "Spectre", "They showed a vessel, Spectre and a tank."],
    ["it flies from a ship", "Spectre", "Spectre is launched from ships. Spectre is a jet drone."],
    ["it stands in a list", "Spectre", "They showed a missile, Spectre, a tank."],
    ["a bare drone is any medium", "Spectre", "The drone Spectre has a range of 1,000 km."],
    ["the craft is of its own medium", "Seagull", "The Seagull USV hunts mines."],
    ["the entry has no maker to differ from", "Phantom", "The vessel called Phantom sailed."],
  ])("not where %s", (_why, name, text) => {
    expect(why(name, text)).toBeUndefined();
  });

  // A craft word beside the name is as often what the system is fired from or at, or a verb.
  it.each([
    ["Shrike", "Each Shrike ships with a spare battery and flies 40 km."],
    ["Shrike", "The company ships Shrike to Ukraine."],
    ["Shrike", "Shrike is a loitering munition that destroys tanks at 40 km."],
    ["Shrike", "Shrike is a small munition launched from ships."],
    ["Shrike", "The Shrike ship trials ended in March; it flew for 13 hours."],
    ["Shrike", "A munition launched from the vessel, designated Shrike, flew 24 hours."],
    ["Shrike", "The anti\u2011ship Shrike flies 40 km."],
    ["Kestrel", "Kestrel is a system that engages aircraft at 25 km."],
    ["Kestrel", "Germany ordered the counter UAV Kestrel turret."],
    ["Halo", "комплекс протидії БПЛА Halo збив 20 шахедів на відстані 6 км"],
    ["Halo", "Станция противодействия БПЛА «Halo» работает на 2 км"],
    ["Halo", "The Halo UAV defence system has shot down 20 drones."],
    ["Canopy", "The aircraft, called Canopy, was jammed. UAV Canopy."],
  ])("not where the craft is something else's: %s: %s", (name, text) => {
    expect(why(name, text)).toBeUndefined();
  });

  it("is the only reading a report waits on", () => {
    const text = "The Striker drone, developed by the Polish company FlyFocus, flies 900 km.";
    expect(why("STRIKER", text)).toBeDefined();
    expect(otherMediumIn(by("STRIKER"), text, catalog)).toBeUndefined();
  });
});

describe("a post about the system itself", () => {
  it.each([
    ["its own maker is named too", "STRIKER", "XTEND showed STRIKER. FlyFocus Striker is another."],
    ["no maker stands beside the name", "STRIKER", "The Striker flies 900 km. FlyFocus is Polish."],
    ["the two makers build another system together", "Patriot", "Raytheon's Patriot has a range."],
    ["the catalogue says the two are one", "Coyote", "Raytheon tests its Coyote interceptor."],
    ["the maker in another script", "Filin", "The Filin missile, developed by JSC NPO Molniya."],
    ["the maker under a longer name", "Spys", "Перехоплювач SPYS компанії Quantum WIY Industries."],
    ["a designation is shared by no one", "AH-64E", "Anduril UK's AH-64E gets a new radar."],
    ["a marketplace makes nothing", "Sivalka", "Sivalka by the Brave1 defense technology cluster."],
    ["the entry has no maker to differ from", "Molnia", "Leonardo's Molnia flies 40 km."],
    [
      "the name also stands alone",
      "Chaparral",
      "Sea Chaparral is old. The Chaparral carries 136 kg.",
    ],
    [
      "the maker, a common word, is named",
      "Anthem",
      "Jet drones Anthem from the startup Covenant.",
    ],
    ["the name is not in the post", "STRIKER", "FlyFocus flies 900 km."],
  ])("%s", (_why, name, text) => {
    expect(why(name, text)).toBeUndefined();
  });
});

describe("a company beside the name that did not make it", () => {
  it.each([
    ["Geran", "A Shahed was shot down by Wild Hornets interceptors. The Shahed flies 40 km."],
    ["Geran", "Збили 1200 «Шахедів» перехоплювачами Bullet від «Генерал Черешня»."],
    ["Geran", "Rheinmetall's Skynex destroyed a Shahed."],
    ["STRIKER", "The Striker was tested by Auterion pilots."],
    ["STRIKER", "The Striker drones bought from Quantum Systems fly 40 km."],
    ["Geran", "Rheinmetall develops Shahed interceptors."],
    ["Geran", "General Cherry's Shahed interceptor flew."],
    ["Geran", "Germany bought protection against Shahed drones from Rheinmetall."],
    ["Geran", "Перехоплювач «Шахедів» від компанії «Генерал Черешня» збив дрон."],
    ["AMRAAM", "General Atomics' YFQ-42A launched an AMRAAM."],
    ["Orca", "The US Navy signed with Saab for sonars on its Orca."],
    ["Orca", "The US Navy signed with Saab and tested its Orca."],
    ["Raptor", "Denmark chose missiles from Kongsberg to arm its Raptor fighters."],
    ["Sting", "Перехоплювач Sting від Диких Шершнів збив дрон."],
    ["Bullet", "General Cherry's Bullet interceptor flies at 300 km/h."],
    ["Sapsan", "The Sapsan missile, developed by Pivdenne Design Bureau."],
    ["Banderol", "Banderol виробництва Кронштадт летить 500 км."],
  ])("%s: %s", (name, text) => {
    expect(why(name, text)).toBeUndefined();
  });
});

describe("a name that is part of other words", () => {
  it.each([
    ["the sea is one of its own", "Neptune", "In the Black Sea Neptune missiles hit a ship."],
    ["a headline's plural", "Pantsir", "Russia Loses Two Pantsir Systems"],
    ["an ordinary word", "Halo", "Kelluu's halo of light. The Halo flies 40 km."],
    ["a drone hunted by it", "Apache", "Apache drone hunting: the Apache fires 40 km."],
    ["a wingman of it", "Apache", "The drone Apache crews fly beside. An Apache flies 40 km."],
  ])("%s", (_why, name, text) => {
    expect(why(name, text)).toBeUndefined();
  });
});

it("reads an entry that took others in under all its names", () => {
  const kept = { ...striker, id: "kept", viewOf: ["kept", striker.id] } as Drone;
  const view = [kept, ...catalog.filter((d) => d !== striker)];
  const c = claim({ evidence: "has a range of 40 km" });
  const v = verifyClaim({
    drone: striker,
    spec: spec("range.max", "km", [c]),
    claim: c,
    text: "The Striker from FlyFocus has a range of 40 km.",
    catalog: view,
    at: AT,
  })!;
  expect(v.decidedBy).toBe("identity.namesake");
});

describe("the verdict", () => {
  const text = "The Striker from FlyFocus has a range of 40 km.";
  const judged = (over: Partial<SpecClaim> = {}) => {
    const c = claim({ evidence: "has a range of 40 km", ...over });
    const s = spec("range.max", "km", [c]);
    return { c, v: verifyClaim({ drone: striker, spec: s, claim: c, text, catalog, at: AT })! };
  };

  it("is uncertain, never rejected", () => {
    const { v } = judged();
    expect(v).toMatchObject({ state: "uncertain", decidedBy: "identity.namesake" });
  });

  it("is not confirmed by the second reader's vote, and says why it waits", () => {
    const { c, v } = judged();
    const read = {
      ...c,
      verification: v,
      entailment: {
        verdict: "supported",
        vote: true,
        independence: "checked",
      } as unknown as NonNullable<SpecClaim["entailment"]>,
    };
    expect(claimGrade(read)).toBe("unconfirmed");
    expect(claimReason(read)?.why).toBe("the report is about another system with the same name");
  });

  it("is a pass for the same words about the entry's own maker", () => {
    const own = text.replace("FlyFocus", "XTEND");
    const c = claim({ evidence: "has a range of 40 km" });
    const s = spec("range.max", "km", [c]);
    const v = verifyClaim({ drone: striker, spec: s, claim: c, text: own, catalog, at: AT })!;
    expect(v.checks.find((k) => k.kind === "identity")!.verdict).toBe("pass");
  });
});

describe("a hostile post", () => {
  // As large as the real catalogue: what cost minutes was asking all of it again at every mention.
  const large = [
    ...catalog,
    ...Array.from({ length: 1500 }, (_, i) =>
      entry(`Filler ${i}`, `Maker${i} Robotics`, [`Partner${i} Aerospace`, "Raytheon Missiles"]),
    ),
  ];
  it.each([
    ["a maker the entry is related to", "Patriot", "Raytheon Patriot ".repeat(3000)],
    ["a maker it is not", "STRIKER", "its Striker, by the company ".repeat(2000)],
    ["one word without an end", "STRIKER", `Striker ${"A-".repeat(200_000)}A`],
  ])("is read in bounded time: %s", (_why, name, text) => {
    const started = Date.now();
    namesakeIn(by(name), text, large);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

import { describe, expect, it } from "vitest";
import { munitionsOwnFigure } from "@/entities/drone/carried-figure";
import { claimGrade } from "@/entities/drone/claim-review";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { verifyClaim } from "@/entities/drone/verification";
import { onlyYardstick } from "@/entities/drone/verification-foreign";
import { ordinaryNames } from "@/entities/drone/verification-ordinary";

const yard = (passage: string, figure: string, ...names: string[]) =>
  onlyYardstick(passage.toLowerCase(), figure, names);

const drone = (name: string, more: Partial<Drone> = {}): Drone =>
  ({ id: name, name, aliases: [], domain: "Land", specs: [], ...more }) as unknown as Drone;

describe("a system that is only what another is measured against", () => {
  const REAPER =
    "Its top speed is 370 km/h, service ceiling 9,000 meters, and range 1,500 km, compared to 480 km/h, 15,000 meters, and 1,900 km for the Reaper.";
  const LOAD =
    "Around 500 kg less than the Reaper, it carries only 480 kg of payload compared to the Reaper’s 1,400 kg.";

  it.each([
    [REAPER, "370", "Reaper"],
    [REAPER, "1,500", "Reaper"],
    [LOAD, "480", "Reaper"],
    [
      "With a wingspan of 20.5 meters, its design is similar to the US MQ-9 Reaper.",
      "20.5",
      "Reaper",
    ],
    [
      "Smaller than the Arrow 2, the missile has a flyout range of up to 2,400 km.",
      "2,400",
      "Arrow 2",
    ],
    ["На відміну від Shahed-136, дрон має дальність 40 км.", "40", "Shahed-136"],
  ])("gives it nothing of the other's: %s (%s)", (passage, figure, name) => {
    expect(yard(passage, figure, name)).toBe(true);
  });

  it.each([
    // The figure it is measured by is its own.
    [REAPER, "480", "Reaper"],
    [REAPER, "1,900", "Reaper"],
    [LOAD, "1,400", "Reaper"],
    ["It carries more than the Reaper (1,400 kg).", "1,400", "Reaper"],
    ["Rockets similar to the American GMLRS—with an 80 km range—are offered.", "80", "GMLRS"],
    ["Lighter than the 2S4, which weighs 27 t, it is towed.", "27", "2S4"],
    // The sentence is about it somewhere.
    ["The Reaper flies higher than the Predator, at 480 km/h.", "480", "Reaper"],
    ["Compared to the Reaper of 2007, the Reaper now flies at 480 km/h.", "480", "Reaper"],
    // A count is no comparison.
    ["Russia launched more than 500 Geran-2 drones with a range of 2,000 km.", "2,000", "Geran-2"],
    ["No name is here, and it flies 40 km.", "40", "Reaper"],
    // The review's sentences (2026-12-27): the figure written another way, a year, a noun, a list.
    [REAPER, "1900 km", "Reaper"],
    [
      "Compared to 2022, when it cost $200,000, the price for the X-55 is now $70,000.",
      "70,000",
      "X-55",
    ],
    [
      "По сравнению с прошлым годом у Shahed-136 дальность выросла до 2000 км.",
      "2000",
      "Shahed-136",
    ],
    ["It is heavier than the Shahed-136 drone, which weighs 200 kg.", "200", "Shahed-136"],
    ["Its load is larger than the Shahed-136 drone's 50 kg payload.", "50", "Shahed-136"],
    ["It is larger than the Shahed-136 (range 2,000 km, payload 50 kg).", "50", "Shahed-136"],
    [
      "Compared to the Shahed-136's 50 kg payload and 2,000 km range, it is modest.",
      "2,000",
      "Shahed-136",
    ],
    ["It is faster than the Shahed-136 at 185 km/h.", "185", "Shahed-136"],
    ["Он быстрее, чем Shahed-136, скорость которого 185 км/ч.", "185", "Shahed-136"],
    // A figure the passage does not hold is not judged.
    [REAPER, "77", "Reaper"],
  ])("leaves a figure that is its own: %s (%s)", (passage, figure, name) => {
    expect(yard(passage, figure, name)).toBe(false);
  });

  it("stays fast on text written to slow it down", () => {
    const at = performance.now();
    for (const junk of [
      "compared to ".repeat(5_000),
      "than the reaper ".repeat(4_000),
      "reaper’s ( ".repeat(4_000),
      "than the us american ".repeat(3_000),
      "compared to 1 ".repeat(5_000),
      "1 ".repeat(30_000),
      "480 ".repeat(20_000),
    ])
      yard(`${junk} compared to 480 km/h for the reaper`, "480", "Reaper", "MQ-9", "Predator B");
    expect(performance.now() - at).toBeLessThan(3_000);
  });
});

describe("the missile's own weight and speed", () => {
  const TOR =
    "produced by fakel, tor-m1’s 9m330 and 9m331 missiles have a launch weight of 165kg and can reach a maximum speed of over mach 2.";
  const launcher = { scope: "counter_uas" } as Partial<Drone>;

  it("is not the system's that fires it", () => {
    expect(munitionsOwnFigure(drone("Tor-M1"), "weight.launch", "165", TOR)).toBeDefined();
    expect(munitionsOwnFigure(drone("Tor-M1"), "speed.max", "over Mach 2", TOR)).toBeDefined();
    const pantsir = "the missile weighs 65 kg at launch and has a maximum speed of 1,100m/s.";
    expect(
      munitionsOwnFigure(drone("Pantsir-S2", launcher), "weight.launch", "65", pantsir),
    ).toBeDefined();
  });

  it("is a missile's own, and the system's where the sentence goes back to it", () => {
    const own = "the missile weighs 1,300 kg at launch.";
    expect(
      munitionsOwnFigure(drone("Arrow 2", { domain: "Air" }), "weight.launch", "1,300", own),
    ).toBeUndefined();
    const back = "the missile weighs 65 kg and the system weighs 30,000 kg.";
    expect(
      munitionsOwnFigure(drone("Pantsir-S2", launcher), "weight", "30,000", back),
    ).toBeUndefined();
    // How far it shoots is the system's reach.
    const reach = "tor-m1’s missiles have a range of 15 km.";
    expect(munitionsOwnFigure(drone("Tor-M1"), "range.max", "15", reach)).toBeUndefined();
    // The sentence names the system again, or tells how fast a target it can hit.
    for (const text of [
      "the missile has two stages, while pantsir-s2 weighs 30,000 kg.",
      "pantsir-s2's missile has two stages, while pantsir-s2 weighs 30,000 kg.",
    ])
      expect(
        munitionsOwnFigure(drone("Pantsir-S2", launcher), "weight", "30,000", text),
        text,
      ).toBeUndefined();
    const target = "the missile can hit targets flying at up to 1,000 m/s.";
    expect(
      munitionsOwnFigure(drone("Pantsir-S2", launcher), "speed.target_max", "1,000", target),
    ).toBeUndefined();
    const moving = "the missiles can be fired on the move at speeds of up to 65 km/h.";
    expect(
      munitionsOwnFigure(drone("Tor-M2", launcher), "speed.max", "65", moving),
    ).toBeUndefined();
    const another = "the kh-101 - russia's newest cruise missile weighs 2,400 kg.";
    expect(munitionsOwnFigure(drone("Kh-101"), "weight", "2,400", another)).toBeUndefined();
    // Another system's missiles say nothing about this one.
    expect(munitionsOwnFigure(drone("Buk-M3"), "weight.launch", "165", TOR)).toBeUndefined();
  });

  it("stays fast on text written to slow it down", () => {
    const at = performance.now();
    for (const junk of ["’s missiles have ", "the missile weighs ", "tor-m1’s ", "165 "])
      munitionsOwnFigure(
        drone("Tor-M1", launcher),
        "weight",
        "165",
        `${junk.repeat(4_000)} 165 kg`,
      );
    expect(performance.now() - at).toBeLessThan(3_000);
  });
});

describe("a name in part capitals", () => {
  const catalog = [drone("SMArt")];
  it("is not named by the ordinary word it starts with", () => {
    expect(ordinaryNames("Laser Guided Smart Munitions, INS/GPS", catalog).own.has("SMArt")).toBe(
      true,
    );
    for (const text of ["The SMArt 155 round uses GPS.", "SMART 155 uses GPS."])
      expect(ordinaryNames(text, catalog).own.has("SMArt"), text).toBe(false);
  });
  it("is named by another spelling when it starts with no common word", () => {
    expect(ordinaryNames("The SkyCtrl jams.", [drone("SKYctrl")]).own.has("SKYctrl")).toBe(false);
  });
});

/** The rule that decides, and whether a second reader's "supported" with a vote confirms it. */
function judged(
  name: string,
  [key, semantic, unit]: [string, string, string],
  raw: string,
  text: string,
  more: Partial<Drone> = {},
  others: string[] = [],
) {
  const claim = {
    id: "c",
    value: raw,
    raw,
    source: "Militarnyi",
    sourceId: "p",
    date: "2026-12-01T00:00:00.000Z",
    evidence: text,
  } as unknown as SpecClaim;
  const spec = { key, label: key, unit, canonicalUnit: unit, semantic, claims: [claim] };
  const d = drone(name, { domain: "Air", specs: [spec as unknown as SpecAttribute], ...more });
  const verification = verifyClaim({
    drone: d,
    spec: spec as unknown as SpecAttribute,
    claim,
    text,
    catalog: [d, ...others.map((n) => drone(n))],
    at: "2026-12-27T00:00:00.000Z",
  })!;
  return {
    state: verification.state,
    rules: verification.checks.map((c) => c.rule),
    voted: claimGrade({
      ...claim,
      verification,
      entailment: { verdict: "supported", vote: true, independence: "checked" },
    } as unknown as SpecClaim),
  };
}
const WEIGHT: [string, string, string] = ["weight", "weight.total", "kg"];
const RANGE: [string, string, string] = ["range", "range.max", "km"];
const SPEED: [string, string, string] = ["speed", "speed.stated", "m/s"];
const unmanned = { scope: "unmanned" } as Partial<Drone>;

describe("the verdict on the whole claim", () => {
  it("doubts a figure of what the system is compared with, and lets a reader settle it", () => {
    const text = "Smaller than the Arrow 2, the missile has a flyout range of up to 2,400 km.";
    const v = judged("Arrow 2", RANGE, "2,400 km", text);
    expect(v.state).toBe("uncertain");
    expect(v.rules).toContain("identity.subject_shift");
    expect(v.voted).toBe("confirmed");
  });

  it("keeps a carried figure held where the sentence also compares", () => {
    for (const [name, attribute, raw, text] of [
      [
        "Shahed-136",
        RANGE,
        "8 km",
        "Unlike the Shahed-136, it carries a missile with a range of 8 km.",
      ],
      [
        "Reaper",
        WEIGHT,
        "300 kg",
        "Similar to the Reaper, it is powered by an engine weighing 300 kg.",
      ],
    ] as const) {
      const v = judged(name, attribute, raw, text, unmanned);
      expect(v.rules, text).toContain("identity.carried");
      expect(v.voted, text).toBe("unconfirmed");
    }
  });

  it("holds the missile's own weight as the system's, whatever a reader says", () => {
    const text = "Tor-M1's 9M330 and 9M331 missiles have a launch weight of 165 kg.";
    const v = judged("Tor-M1", ["weight_launch", "weight.launch", "kg"], "165 kg", text);
    expect(v.rules).toContain("identity.carried");
    expect(v.voted).toBe("unconfirmed");
  });

  it("holds a carried figure also when whose sentence it is was in doubt already", () => {
    const text = "The Shahed-136 and the Lancet-3: the Shahed-136 carries a bomb weighing 50 kg.";
    const v = judged("Shahed-136", WEIGHT, "50 kg", text, unmanned, ["Lancet-3"]);
    expect(v.rules).toContain("identity.carried");
    expect(v.voted).toBe("unconfirmed");
    // Not a range that may be a launcher's own: that doubt stays the one a reader settles.
    const reach = "The Buk-M3 and the Tor-M2: the Buk-M3 fires a missile with a range of 70 km.";
    const own = judged("Buk-M3", RANGE, "70 km", reach, { domain: "Land" }, ["Tor-M2"]);
    expect(own.rules).toContain("identity.both_named");
  });

  it("holds a muzzle velocity and a shortest range, whatever a reader says", () => {
    const guns = "The Pantsir-S2 has cannons with a muzzle velocity of 960 m/s.";
    expect(judged("Pantsir-S2", SPEED, "960 m/s", guns).voted).toBe("unconfirmed");
    const near = "The Tor-M1 has a minimum range of 1.5 km.";
    expect(judged("Tor-M1", RANGE, "1.5 km", near).voted).toBe("unconfirmed");
  });
});

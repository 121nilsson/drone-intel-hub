import { describe, expect, it } from "vitest";
import { clausesOf } from "@/shared/infra/heuristics/attribution";
import { resolveSystems } from "@/shared/infra/heuristics/names";
import type { Drone } from "@/entities/drone/types";

const d = (id: string, name: string, aliases: string[] = []) =>
  ({ id, name, aliases, specs: [] }) as unknown as Drone;

const CATALOG = [
  d("power", "POWER"),
  d("ahead", "AHEAD"),
  d("lynx", "Lynx"),
  d("iris", "IRIS"),
  d("iris-t", "IRIS-T"),
  d("geran", "Geran", ["Shahed"]),
  d("geran-2", "Geran-2", ["Shahed-136", "Shahed"]),
  d("shahed-131", "Shahed-131", ["Shahed"]),
  d("kalibr", "Kalibr"),
  d("viper", "sea viper"),
];
const ids = (raw: string) =>
  resolveSystems(raw, CATALOG)
    .flatMap((s) => (s.matchId ? [s.matchId] : []))
    .sort();

describe("an ordinary word is not the system of the same name", () => {
  it.each([
    "The jammer runs on battery power and the crew moved ahead.",
    "Power comes from a turbocharged piston engine.",
    "Two drones flew. Ahead of the exhibition, the company said little.",
    "Гармата калібру 30 мм встановлена на шасі.",
  ])("leaves %j alone", (raw) => expect(ids(raw)).toEqual([]));

  it.each([
    ["The POWER drone flew for ten minutes.", ["power"]],
    ["Rheinmetall showed AHEAD ammunition.", ["ahead"]],
    // Inside a sentence the capital is the name's own.
    ["The crew launched Power at dawn.", ["power"]],
    // The capital that opens a sentence says nothing against a name written that way.
    ["Lynx entered service.", ["lynx"]],
    ["Ракети «Калібр» запустили з моря.", ["kalibr"]],
    // The entry itself is in small letters.
    ["A sea viper was towed away.", ["viper"]],
  ])("still finds the system in %j", (raw, found) => expect(ids(raw)).toEqual(found));

  it.each(["Уночі шахеди атакували місто.", "Ночью шахеды атаковали город."])(
    "knows the names reports write in small letters: %j",
    (raw) => expect(ids(raw)).toEqual(["geran"]),
  );
});

describe("one mention names one system", () => {
  it("files the longer name, not the name inside it", () => {
    expect(ids("Germany sent IRIS-T launchers.")).toEqual(["iris-t"]);
    expect(ids("The IRIS radar stood beside IRIS-T launchers.")).toEqual(["iris", "iris-t"]);
  });

  it("files a family's alias under the family, a numbered one under its variant", () => {
    expect(ids("A Shahed hit the depot.")).toEqual(["geran"]);
    expect(ids("A Shahed-136 hit the depot.")).toEqual(["geran-2"]);
    expect(ids("A Shahed-131 hit the depot.")).toEqual(["shahed-131"]);
    expect(ids("A Shahed-136 and another Shahed hit the depot.")).toEqual(["geran", "geran-2"]);
  });

  it("keeps two entries that a mention names equally well", () => {
    const twins = [d("a", "Hornet One", ["Hornet"]), d("b", "Hornet Two", ["Hornet"])];
    expect(resolveSystems("A Hornet flew.", twins).map((s) => s.matchId)).toEqual(["a", "b"]);
  });
});

describe("whose sentence it is", () => {
  const sure = (...names: string[]) => ({ names, sure: true });
  const unsure = (...names: string[]) => ({ names, sure: false });

  it("carries the subject on to sentences that name no system", () => {
    const [hornet] = clausesOf("The Hornet is a new drone. It has a range of 40 km.", [
      sure("Hornet"),
    ]);
    expect(hornet).toContain("40 km");
  });

  it("carries it through all lines of a spec sheet, but only two sentences of prose", () => {
    const sheet = ["Hornet", ...[1, 2, 3, 4, 5].map((n) => `• Figure: ${n} km`)].join("\n");
    expect(clausesOf(sheet, [sure("Hornet")])[0]).toContain("5 km");
    const prose = "The Hornet flew. It took 1 hour. Crews had 2 days. The city has 3 airports.";
    const [own] = clausesOf(prose, [sure("Hornet")]);
    expect(own).toContain("2 days");
    expect(own).not.toContain("3 airports");
  });

  it("never carries over another named system", () => {
    const [hornet, viper] = clausesOf("The Hornet flew. The Viper followed. It reached 90 km/h.", [
      sure("Hornet"),
      sure("Viper"),
    ]);
    expect(hornet).not.toContain("90");
    expect(viper).toContain("90");
  });

  it("gives a sentence after one with two subjects to neither", () => {
    const own = clausesOf("Hornet and Viper flew. It reached 90 km/h.", [
      sure("Hornet"),
      sure("Viper"),
    ]);
    expect(own.join()).not.toContain("90");
  });

  it("ends when another system is brought in late in a sentence", () => {
    const [hornet] = clausesOf(
      "The Hornet flew. The company, which showed at the same exhibition in Paris, makes the Viper. It reached 90 km/h.",
      [sure("Hornet"), sure("Viper")],
    );
    expect(hornet).not.toContain("90");
  });

  it.each([
    "The RQ-70 has a range of 100 km.",
    "Earlier the firm showed a similar interceptor with a range of 100 km.",
    "Раніше компанія представила схожий дрон з дальністю 100 км.",
  ])("ends at a sentence about something else: %j", (next) => {
    expect(clausesOf(`The Hornet flew. ${next}`, [sure("Hornet")])[0]).not.toContain("100");
  });

  it("gives a numbered variant's sentence to the variant, not to the family inside its name", () => {
    const [family, variant] = clausesOf("The Geran-5 can fly at up to 600 km/h.", [
      sure("Geran"),
      sure("Geran-5"),
    ]);
    expect(family).toBe("");
    expect(variant).toContain("600");
    expect(clausesOf("The Geran flies at 180 km/h.", [sure("Geran"), sure("Geran-5")])).toEqual([
      "The Geran flies at 180 km/h.",
      "",
    ]);
  });

  it("does not take a mention from a system for a phrase that may be no name", () => {
    const [own] = clausesOf("The Skyhammer Interceptor flew. It has a range of 30 km.", [
      sure("Skyhammer"),
      unsure("Skyhammer Interceptor"),
    ]);
    expect(own).toContain("30 km");
  });

  it.each([
    ["In addition to the Hornet, the firm makes the Viper."],
    ["На відміну від Hornet, ракета Viper велика."],
    ["В отличие от Hornet, ракета Viper велика."],
  ])("does not carry on a system only compared with: %s", (first) => {
    const [hornet, viper] = clausesOf(`${first} It reached 90 km/h.`, [
      sure("Hornet"),
      sure("Viper"),
    ]);
    expect(hornet).not.toContain("90");
    expect(viper).toContain("90");
  });

  it("does not take the subject from what a pronoun's sentence compares with", () => {
    const [hornet] = clausesOf("It was developed from the Hornet. It reached 90 km/h.", [
      sure("Hornet"),
    ]);
    expect(hornet).not.toContain("90");
    const [viper] = clausesOf(
      "The Viper flew. It was developed from the Hornet. It reached 90 km/h.",
      [sure("Viper"), sure("Hornet")],
    );
    expect(viper).toContain("90");
  });

  it("does not let a capitalised phrase take the subject", () => {
    const [hornet] = clausesOf("The Hornet flew. Key Points: it reached 90 km/h.", [
      sure("Hornet"),
      unsure("Key Points"),
    ]);
    expect(hornet).toContain("90");
  });

  it("does not take the subject from a label's value", () => {
    const own = clausesOf("Wildfire\n• Role: replaces the Reaper\n• Range: 300 km", [
      sure("Wildfire"),
      sure("Reaper"),
    ]);
    expect(own[1]).not.toContain("300");
  });
});

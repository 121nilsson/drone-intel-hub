import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { makerReader } from "@/entities/link-graph/maker-quotes";
import { systemNamer } from "@/entities/link-graph/quote";

const system = (name: string, aliases: string[] = [], summary = "") =>
  ({ id: name, name, aliases, summary, cyrillic: "" }) as unknown as Drone;

const says = (sentence: string, name: string, maker: string, aliases: string[] = []) =>
  makerReader(system(name, aliases), maker, systemNamer())?.sentence(sentence) === sentence;

/** Sentences of the archive, read on 2026-12-29. */
describe("a sentence that says who makes a system", () => {
  it.each([
    ["Germany selects Raytheon's SPY-6(V)1 for its F127 frigates", "SPY-6(V)1", "Raytheon"],
    [
      "Army soldiers in Germany are training with AZAK&#8217;s S26 unmanned ground vehicle.",
      "S26",
      "AZAK",
    ],
    ["At least two Boeing KC-135 tankers left the base.", "KC-135", "Boeing"],
    [
      "The branch is awaiting the Rheinmetall-made Skyranger 30 self-propelled gun.",
      "Skyranger 30",
      "Rheinmetall",
    ],
    [
      "Leidos, which makes an ALPV, said that its vessel could carry five tons.",
      "ALPV",
      "Leidos (one ALPV maker)",
    ],
    [
      "German company Helsing has unveiled the AD-1 Inferno, a jet-powered interceptor.",
      "AD-1 Inferno",
      "Helsing",
    ],
    [
      "On April 13, Kalashnikov Concern announced the start of trials for its Krona system.",
      "Krona",
      "Kalashnikov Concern",
    ],
    [
      "The Banderol, developed by Russia’s Kronstadt company, was first detailed in spring.",
      "Banderol",
      "Kronstadt",
    ],
    [
      "The Italian Air Force has ordered two MQ-9A Reaper aircraft (RPA) from General Atomics.",
      "MQ-9A Reaper",
      "General Atomics",
    ],
    ["Безпілотник BULLDOG від ROBONEERS пройшов випробування", "BULLDOG", "ROBONEERS"],
    [
      "Перуанські F-16 отримають систему Viper Shield виробництва американської компанії L3Harris.",
      "Viper Shield",
      "L3Harris",
    ],
    [
      "Компания «Феникс групп» разработала скоростную беспилотную платформу «Пинот».",
      "Пинот",
      "Феникс групп",
    ],
  ])("%s", (sentence, name, maker) => {
    expect(says(sentence, name, maker)).toBe(true);
  });

  it.each([
    [
      "Raytheon, the prime contractor for the PAC-2 GEM-T, and Lockheed Martin, which builds PAC-3 interceptors, expand.",
      "PAC-2",
      "Lockheed Martin",
    ],
    [
      "The YFQ-42A Vengeance proposed by General Atomics and the YFQ-44A Fury proposed by Anduril took part.",
      "YFQ-42A Vengeance",
      "Anduril",
    ],
    ["Rheinmetall's Skynex destroyed a Shahed over Odesa.", "Shahed", "Rheinmetall"],
    ["A Shahed was shot down by Rheinmetall's Skynex.", "Shahed", "Rheinmetall"],
    [
      "The SAMP/T, manufactured by EuroSAM (a joint venture of MBDA and Thales), is an alternative.",
      "SAMP/T",
      "MBDA",
    ],
    [
      "Kongsberg’s announcement says DESNA complements NASAMS, in Ukraine since 2022.",
      "NASAMS",
      "Kongsberg",
    ],
    [
      "Peru has signed a contract with Lockheed Martin that completes its planned purchase of F-16 jets.",
      "F-16",
      "Lockheed Martin",
    ],
    ["Boeing helped Ukraine with its Neptune missiles.", "Neptune", "Boeing"],
    ["Saab spoke first. Gripen E was shown later.", "Gripen E", "Saab"],
    ["WASHINGTON: Saab\nGripen E lands", "Gripen E", "Saab"],
  ])("does not take: %s", (sentence, name, maker) => {
    expect(says(sentence, name, maker)).toBe(false);
  });

  it("takes a maker's name inside the system's for no statement", () => {
    expect(says("Bayraktar TB2 drones flew again.", "Bayraktar TB2", "Bayraktar")).toBe(false);
    expect(says("ZALA Lancet drones flew again.", "ZALA Lancet", "ZALA", ["Lancet"])).toBe(false);
    expect(says("ZALA Lancet drones flew again.", "Lancet", "ZALA")).toBe(true);
  });

  it.each([
    "Boeing never built the Orca.",
    "Boeing has not developed the Orca on time.",
    "Boeing hasn't built the Orca.",
    "The Orca was not made by Boeing, officials say.",
    "Boeing denied making the Orca.",
    "Boeing stopped producing the Orca last year.",
    "Boeing could build the Orca.",
    "Boeing не разрабатывал Orca.",
  ])("does not take a sentence that denies it: %s", (sentence) => {
    expect(says(sentence, "Orca", "Boeing")).toBe(false);
  });

  it.each([
    "Boeing's Orca fuselages arrive.",
    "Boeing makes Orca helmets.",
    "Boeing Orca engine parts are late.",
    "Orca warheads built by Boeing were seen.",
    "The Orca took parts from Boeing.",
    "Boeing Orca rival unveiled.",
    "Boeing developed an anti-Orca drone.",
    "Boeing developed an Orca-like drone.",
    "Boeing's CEO saw Orca.",
    "The Orca (Boeing has no part in it) flew.",
  ])("does not take a part, a rival or a visitor: %s", (sentence) => {
    expect(says(sentence, "Orca", "Boeing")).toBe(false);
  });

  it("takes the system's short name in brackets, and a version of it", () => {
    expect(says("Boeing makes the Long Orca Missile (ORCA) for the navy.", "ORCA", "Boeing")).toBe(
      true,
    );
    expect(says("Boeing has unveiled the Orca-P glide bomb.", "Orca", "Boeing")).toBe(true);
  });

  it("takes a company that is part of another", () => {
    const s = "FUSE, part of Elbit Systems, presented its UTF Launch System in September.";
    expect(says(s, "UTF Launch System", "FUSE")).toBe(true);
  });

  it("does not take a part or a namesake the sentence calls something the entry is not", () => {
    const reads = (sentence: string, name: string, maker: string, summary: string) =>
      makerReader(
        system(name, name === "MH-60R" ? ["Seahawk"] : [], summary),
        maker,
        systemNamer(),
      )?.sentence(sentence) === sentence;
    const f16 = "Combat aviation, primarily F-16 multirole fighters, downed most of the drones.";
    expect(reads("Raytheon makes the F-16 radar.", "F-16", "Raytheon", f16)).toBe(false);
    expect(reads("Lockheed Martin makes the F-16 jet.", "F-16", "Lockheed Martin", f16)).toBe(true);
    const seahawk = "New Zealand orders five MH-60R Seahawk helicopters from the United States.";
    expect(reads("A Leidos-built Seahawk MUSV sailed.", "MH-60R", "Leidos", seahawk)).toBe(false);
    const giraffe = "Kraken integrates its vessel with the Giraffe 1X radar.";
    expect(reads("Saab makes the Giraffe 1X radar.", "Giraffe 1X", "Saab", giraffe)).toBe(true);
    const heli = "The MH-60R helicopter hunts submarines.";
    expect(reads("Sikorsky makes the MH-60R aircraft.", "MH-60R", "Sikorsky", heli)).toBe(true);
    // An entry that says nothing of what it is settles nothing.
    expect(reads("Raytheon makes the F-16 radar.", "F-16", "Raytheon", "")).toBe(true);
  });

  it("takes the maker in brackets after the name", () => {
    expect(says("The Orca (Boeing) flew.", "Orca", "Boeing")).toBe(true);
    expect(says("The Orca (Boeing, USA) flew.", "Orca", "Boeing")).toBe(true);
  });

  it("does not take a common word for the system, or a list for a sentence", () => {
    expect(says("Saab made ahead of winter 40 orders.", "AHEAD", "Saab")).toBe(false);
    expect(says(`Saab's Gripen E ${"and more ".repeat(60)}`, "Gripen E", "Saab")).toBe(false);
  });

  it("stays quick on a sentence made to be slow", () => {
    const t = performance.now();
    says(`Saab's ${"a-".repeat(180)} Gripen E`, "Gripen E", "Saab");
    says(`Saab ${"( ".repeat(180)} Gripen E`, "Gripen E", "Saab");
    expect(performance.now() - t).toBeLessThan(200);
  });
});

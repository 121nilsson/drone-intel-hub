import { describe, expect, it } from "vitest";
import { onlyEarlier, saysEarlier } from "@/entities/drone/earlier-use";
import type { SupplyComponent } from "@/entities/drone/types";
import { buildLinkGraph } from "@/entities/link-graph/build";
import { wasEarlier, type LinkEdge } from "@/entities/link-graph/types";
import { drone, part } from "./link-graph-fixtures";

/** The first three quotes of each list are stored ones, 2026-12-30. */
describe("a part a system is said to have had", () => {
  const chip = "XILINX Kintex-7 programmable logic chip";
  const swapped = `the critical ${chip} (originally made in the US) has been swapped for a microchip from Beijing Microelectronics Technology (China)`;
  it.each([
    ["Starlink", "at one point, Starlink-based real-time control"],
    [chip, swapped],
    [`${chip} (replaced by Beijing Microelectronics Technology microchip)`, swapped],
    ["Starlink", "The drone no longer uses Starlink"],
    ["Starlink", "It carried Starlink at one point."],
    ["Starlink", "At one point it used Starlink."],
    ["Starlink", "On the drone, Starlink use has since been halted"],
  ])("%s: %s", (name, quote) => expect(saysEarlier(name, quote)).toBe(true));

  it.each([
    ["Beijing Microelectronics Technology microchip", swapped],
    [
      "Kometa-M navigation unit",
      "The Kometa-M navigation unit replaced the Iranian multi-constellation receiver, optimizing the system for GLONASS satellite navigation",
    ],
    [
      "Engine / motor",
      "a Chinese DLE60 two-stroke engine, previously identified in early versions",
    ],
    ["AS-3159 array faces", "the four AS-3159 array faces, which will be replaced by four arrays"],
    ["Starlink", "At one point the operators lost the Starlink link"],
    ["Starlink", "Starlink has not been replaced by anything"],
    ["Starlink", "The Starlink terminal's old antenna has been replaced by a flat one"],
    ["Jetson", "It no longer needs a pilot, since the Jetson steers it"],
    ["Engine", "The Iranian engine has been replaced by a Chinese engine"],
    ["Engine", "Engine has been replaced by a Chinese one"],
    ["Camera", "The daylight camera has been replaced with a thermal camera"],
    ["Jet engine", "The turbojet engine has been replaced by a jet engine"],
    ["Starlink", "At one point Starlink was jammed, and the drone turned back"],
    ["Starlink", "The crew lost Starlink at one point"],
    ["Starlink", "At one point, Starlink-based control was considered but never fitted"],
    ["Kometa-M", "It had a Kometa-M at one point of the hull"],
    ["Starlink", "The drone no longer uses Starlink alone"],
    ["Kometa", "It no longer uses Kometa-M but the newer Kometa"],
    ["Kometa", "It no longer uses Kometa-M."],
    ["DLE60", "It no longer has DLE60 supply problems"],
    ["Starlink", "Reports that it no longer uses Starlink are false"],
    ["Starlink", "It will no longer use Starlink from 2028"],
    ["Jetson Orin", "Exports of the Jetson Orin have been halted"],
    ["R500", "Production of the R500 has been discontinued"],
    ["R500", "The R500 has been replaced by a TJ150 in the Geran-3, not in the Geran-2"],
    ["R500", "The R500 has been replaced by a fresh one of the same type"],
    ["MD-550", "In the Geran-3, the MD-550 has been replaced by a turbojet"],
    ["MD-550", "It resembles the Geran-3, which no longer uses an MD-550."],
    ["Starlink", "The export version no longer uses Starlink."],
    ["Starlink", "The brigade no longer uses Starlink."],
    ["DLE60 engine", "The DLE60 engine has been replaced with a new one after the crash"],
    ["GPS receiver", "The GPS receiver has been replaced by a newer, jam-resistant model"],
    ["Jetson Orin", "In one captured example the Jetson Orin has been replaced by a cheaper board"],
    ["Starlink", "At one point, Starlink-based control was lost and the boat went dark"],
    ["Starlink", "On the drone, Starlink use has been halted over Crimea"],
    ["Starlink", "On the drone, Starlink use has been halted temporarily"],
    ["GPS", "The missile relied on GPS at one point, then switched to terminal homing"],
    ["Starlink", undefined],
    ["", "at one point"],
  ])("not %s: %s", (name, quote) => expect(saysEarlier(name, quote)).toBe(false));

  it("goes for the link only when no report says otherwise", () => {
    const link = (...earlier: boolean[]) =>
      ({
        kind: "carries",
        reports: earlier.map((e) => ({ textKind: "quote", ...(e ? { earlier: true } : {}) })),
      }) as LinkEdge;
    expect(wasEarlier([link(true)])).toBe(true);
    expect(wasEarlier([link(true, false)])).toBe(false);
    expect(wasEarlier([link(true), link(false)])).toBe(false);
    expect(wasEarlier([link()])).toBe(false);
    expect(wasEarlier([link(true), link()])).toBe(false);
  });

  const once = "at one point, Starlink-based control";
  const now = "Kite flies on a Starlink link";
  const said = (evidence: string, sourceId: string, manufacturer = ""): SupplyComponent =>
    part({ part: "Starlink", manufacturer, evidence, sourceId });
  it.each<[string, SupplyComponent[], boolean]>([
    ["one report of it", [said(once, "p1")], true],
    ["another post that has it", [said(once, "p1"), said(now, "p2")], false],
    ["one post read twice", [said(once, "p1", "SpaceX"), said(now, "p1", "SpaceX Inc.")], false],
    [
      "a reading without quote or post",
      [{ ...said(once, "p1"), also: [part({ part: "Starlink" })] }],
      true,
    ],
  ])("is the same on Links and in the dossier: %s", (_, components, earlier) => {
    const links = buildLinkGraph([drone("kite", { name: "Kite", components })], []).edges.filter(
      (e) => e.kind === "carries",
    );
    expect(wasEarlier(links)).toBe(earlier);
    for (const c of components) expect(onlyEarlier(components, c)).toBe(earlier);
  });
});

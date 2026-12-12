import type { FamilyAttribute, VariantLine } from "@/entities/drone/family-figures";
import { supportDetail } from "./source-profiles";

const sourcesOf = (n: number) => `${n} source${n === 1 ? "" : "s"}`;

/** What stands behind one variant's figure: its sources and whose word they are. */
export const backing = (l: VariantLine) =>
  `${sourcesOf(l.consensus.sources)}${l.consensus.support ? ` · ${supportDetail(l.consensus.support)}` : ""}`;

/** The same with the state in words, for the tile where there is no room for tags. */
export const lineState = (l: VariantLine) =>
  `${backing(l)}${l.consensus.disputed ? " · disputed" : ""}${l.consensus.unconfirmed ? " · unconfirmed" : ""}`;

/** "185 km/h – 600 km/h" across the variants, or the one variant's figure. */
export const rangeText = (a: FamilyAttribute): string =>
  a.range?.display ?? a.lines[0]?.consensus.display ?? "";

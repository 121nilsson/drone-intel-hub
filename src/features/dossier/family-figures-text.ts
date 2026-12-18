import type { FamilyAttribute, VariantLine } from "@/entities/drone/family-figures";
import { supportDetail } from "./source-profiles";

const sourcesOf = (n: number) => `${n} source${n === 1 ? "" : "s"}`;

/** What stands behind one variant's figure: its sources and whose word they are. */
export const backing = (l: VariantLine) =>
  `${sourcesOf(l.consensus.sources)}${l.consensus.support ? ` · ${supportDetail(l.consensus.support)}` : ""}`;

/** A textual or bounded value from one variant may not describe the others. */
export const rangeText = (a: FamilyAttribute): string =>
  a.range?.display ??
  (new Set(a.lines.map((l) => l.consensus.display)).size > 1
    ? "Varies by variant"
    : (a.lines[0]?.consensus.display ?? ""));

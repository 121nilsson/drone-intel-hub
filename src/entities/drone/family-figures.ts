import { consensus, type Consensus, type ConsensusOptions } from "./consensus";
import { familyIndex } from "./relations";
import { groupSpecs, topSpecs, type SpecGroupId } from "./spec-groups";
import { sameAttribute } from "./spec-engine";
import type { Drone, SpecAttribute } from "./types";

/**
 * What a family's dossier shows instead of one blended figure. A family (Geran) is reported under
 * its name by posts about its variants (the piston Geran-2, the jet Geran-3), so one consensus over
 * those claims reads like one aircraft's speed. This reads the variants' own figures instead: per
 * attribute, the range across the variants and one line per variant with its own consensus (the
 * one function, consensus.ts). Figures filed on the family entry itself are returned apart, for the
 * page to show as reported for the family as a whole. Nothing is moved or re-filed; pure.
 */

export interface VariantLine {
  id: string;
  name: string;
  spec: SpecAttribute;
  consensus: Consensus;
}

export interface FamilyAttribute {
  /** One of the variants' specs, standing for the attribute (label, key, unit). */
  spec: SpecAttribute;
  /** One line per variant that has the attribute, by name. */
  lines: VariantLine[];
  /**
   * The lowest and highest variant figure, when two or more variants give a number and they
   * differ. `display` joins their displayed values ("185 km/h – 600 km/h").
   */
  range?: { low: VariantLine; high: VariantLine; display: string };
}

export interface FamilyFigures {
  variants: { id: string; name: string }[];
  attributes: FamilyAttribute[];
  /** The family entry's own specs, in the order stored: reported for the family as a whole. */
  own: SpecAttribute[];
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true });

/**
 * The family's figures by variant, or undefined when the entry is not classed family or none of its
 * variants holds a figure: the page then looks as it does for any entry.
 */
export function familyFigures(
  family: Drone,
  catalog: readonly Drone[],
  options: ConsensusOptions = {},
): FamilyFigures | undefined {
  if (family.systemClass !== "family") return undefined;
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const variants = [...familyIndex(catalog).variantsOf(family.id)]
    .map((id) => byId.get(id))
    .filter((d): d is Drone => !!d && d.id !== family.id && d.specs.length > 0)
    .sort(byName);
  if (!variants.length) return undefined;

  const attributes: FamilyAttribute[] = [];
  for (const v of variants)
    for (const spec of v.specs) {
      if (!spec.claims.length) continue;
      const line: VariantLine = {
        id: v.id,
        name: v.name,
        spec,
        consensus: consensus(spec, options),
      };
      const at = attributes.find((a) => sameAttribute(a.spec, spec));
      if (at) at.lines.push(line);
      else attributes.push({ spec, lines: [line] });
    }
  for (const a of attributes) {
    const numeric = a.lines.filter((l) => l.consensus.median !== undefined);
    if (numeric.length < 2) continue;
    const sorted = [...numeric].sort((x, y) => x.consensus.median! - y.consensus.median!);
    const low = sorted[0]!;
    const high = sorted.at(-1)!;
    if (low.consensus.median === high.consensus.median) continue;
    a.range = { low, high, display: `${low.consensus.display} – ${high.consensus.display}` };
  }
  return {
    variants: variants.map((v) => ({ id: v.id, name: v.name })),
    attributes,
    own: family.specs,
  };
}

/** The `n` best-known defining attributes across the variants, best first (the key-figure tiles). */
export function familyHeadlines(figures: FamilyFigures, n: number): FamilyAttribute[] {
  const bySpec = new Map(figures.attributes.map((a) => [a.spec, a]));
  return topSpecs(
    figures.attributes.map((a) => a.spec),
    n,
  ).map((s) => bySpec.get(s)!);
}

/** The attributes in the table's groups and reading order, as `groupSpecs` orders specs. */
export function familyGroups(
  figures: FamilyFigures,
): { id: SpecGroupId; label: string; attributes: FamilyAttribute[] }[] {
  const bySpec = new Map(figures.attributes.map((a) => [a.spec, a]));
  return groupSpecs(figures.attributes.map((a) => a.spec)).map((g) => ({
    id: g.id,
    label: g.label,
    attributes: g.specs.map((s) => bySpec.get(s)!),
  }));
}

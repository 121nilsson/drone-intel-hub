import type { ExtractedSpec, Extraction, SystemExtraction } from "./types";

/**
 * The heuristic's reading as an extraction prompt shows it: the systems it tied to the catalogue
 * and every figure, band, part and observation it read, with the quotes it has.
 *
 * The heuristic proposes each capitalised term near a drone word as a system ("National", "Trump",
 * "JOIN"), with an empty slice for each. In 623 posts of December 2026, 6,776 of the 7,622 systems it
 * listed matched no entry and 308 of those held a fact, and the block was longer than the post it
 * came from. A name that matched nothing and holds nothing tells the model only that the post
 * contains the word, which it reads for itself.
 *
 * No figure is left out: one the model drops is recorded as dropped (`provenance` "heuristic"), and
 * that is only true of a figure it was shown. A figure held by a system is not repeated at the top,
 * unless the top has it from another passage. The post's domain, origin and operators are left out:
 * they are read off words anywhere in the post and carry no quote. Pure; the extraction keeps them.
 */

type FactList = "rfBands" | "payloads" | "sensors" | "components" | "guidance";
const FACT_LISTS: readonly FactList[] = [
  "rfBands",
  "payloads",
  "sensors",
  "components",
  "guidance",
];

/** What says how the reading was made, not what the post says. */
const BOOKKEEPING: ReadonlySet<string> = new Set([
  "confidence",
  "rationale",
  "metadata",
  "producer",
  "provenance",
  "matchedVia",
  "ruleIds",
  "topLevel",
]);

const figure = (s: ExtractedSpec) =>
  JSON.stringify([s.key, s.value, s.unit ?? null, s.evidence ?? null]);

const holdsFacts = (s: SystemExtraction) =>
  s.specs.length > 0 || FACT_LISTS.some((k) => !!s[k]?.length);

/** The observations as JSON for the prompt, or undefined when there is nothing to show. */
export function promptObservations(e: Extraction): string | undefined {
  const slices = (e.systemExtractions ?? []).filter(holdsFacts);
  const figures = new Set(slices.flatMap((s) => s.specs.map(figure)));
  const shown: Record<string, unknown> = {
    // A variant of a known system is told by the catalogue too, although it matches no entry.
    systems: (e.systems ?? []).filter((s) => s.matchId || s.variantOf),
    systemExtractions: slices,
    specs: e.specs.filter((s) => !figures.has(figure(s))),
  };
  for (const k of FACT_LISTS) {
    const held = new Set(slices.flatMap((s) => (s[k] ?? []).map((x) => JSON.stringify(x))));
    shown[k] = (e[k] ?? []).filter((x) => !held.has(JSON.stringify(x)));
  }
  const text = JSON.stringify(shown, (key, value: unknown) =>
    BOOKKEEPING.has(key) || (Array.isArray(value) && !value.length) ? undefined : value,
  );
  return text === "{}" ? undefined : text;
}

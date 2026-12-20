import {
  quoteSpans,
  systemRegions,
  systemsHolding,
  type RegionSystem,
} from "@/entities/drone/system-regions";
import type { ExtractedSpec, Extraction } from "@/entities/drone/types";

/**
 * Variant A of the two-step extraction plan (docs/plans/two-step-extraction.md): on a post that
 * names several systems, a figure is filed under the system in whose region its quote stands,
 * not only somewhere in the post. No model; rewrites the slices in place, and runs after the evidence brake, so every quote it reads is
 * in the post. Off in production until the offline comparison shows it does better
 * (`PipelineDeps.regionFiling`).
 *
 * - A figure whose quote stands only in another listed system's region moves to that system.
 * - A figure whose quote stands in two other systems' regions, and not its own, is dropped: the
 *   rule cannot tell which of them it belongs to.
 * - A figure whose quote stands only in sentences its system shares with a system that has no
 *   catalogue entry is dropped: the verifier's `direct` path does not see an uncatalogued second
 *   name, so it would pass the figure whichever system it is about.
 * - A figure whose quote stands in no region (a headline before any name, a table under none)
 *   stays where the model filed it and is counted as unplaced. The plan re-quotes it against its
 *   system's region; that costs a call and waits until the comparison shows these matter.
 * - A heuristic figure the model's slices do not carry (today it is lost on a multi-system post,
 *   which reads only the slices) is filed under the one system whose region holds its quote.
 *
 * Identity is not touched: the systems are the model's, as in `combineExtractions`.
 */
export interface RegionFilingResult {
  moved: number;
  dropped: number;
  unplaced: number;
  /** Heuristic figures filed under a system by region, that no slice carried. */
  filed: number;
}

export function fileByRegion(
  raw: string,
  own: string,
  extraction: Extraction,
  /** The names of a catalogue entry: a slice matched to one is also written as those. */
  entryNames: (id: string) => readonly string[] = () => [],
): RegionFilingResult {
  const result: RegionFilingResult = { moved: 0, dropped: 0, unplaced: 0, filed: 0 };
  const slices = extraction.systemExtractions;
  if (!slices || slices.length < 2) return result;
  // Keyed by index: two slices can carry the same name, and the rule must not join them.
  const systems: RegionSystem[] = slices.map((s, i) => ({
    name: String(i),
    names: [s.name, ...(s.aliases ?? []), ...(s.matchId ? entryNames(s.matchId) : [])],
  }));
  // A region never runs from the post's own text into the image text joined after it.
  const boundaries = raw !== own && raw.startsWith(own) ? [own.length] : [];
  const regions = systemRegions(raw, systems, boundaries);
  const uncatalogued = new Set(slices.flatMap((s, i) => (s.matchId ? [] : [String(i)])));

  const placeOf = (spec: ExtractedSpec) => {
    const proof = spec.evidence ?? spec.raw;
    if (!proof) return undefined;
    const spans = quoteSpans(raw, String(proof));
    if (!spans.length) return undefined;
    const held = systemsHolding(regions, spans).systems;
    const ownPieces = (i: number) =>
      (regions.get(String(i)) ?? []).filter((p) =>
        spans.some((s) => s.start < p.end && s.end > p.start),
      );
    return { held, ownPieces };
  };

  const incoming: ExtractedSpec[][] = slices.map(() => []);
  const kept = slices.map((slice, i) =>
    slice.specs.filter((spec) => {
      const place = placeOf(spec);
      if (!place || place.held.size === 0) {
        if (place) result.unplaced++;
        return true;
      }
      if (place.held.has(String(i))) {
        const pieces = place.ownPieces(i);
        const sharedOnly = pieces.every((p) => p.shared);
        const withUncatalogued = [...place.held].some(
          (j) => j !== String(i) && uncatalogued.has(j),
        );
        if (sharedOnly && withUncatalogued && !uncatalogued.has(String(i))) {
          result.dropped++;
          return false;
        }
        return true;
      }
      if (place.held.size === 1) {
        incoming[Number([...place.held][0])]!.push(spec);
        result.moved++;
        return false;
      }
      result.dropped++;
      return false;
    }),
  );

  // Heuristic figures at the top level that no slice carries: filed by region, or left where
  // they are (unread on a multi-system post, as today).
  const carried = new Set(slices.flatMap((s) => s.specs.map(sameFigure)));
  for (const spec of extraction.specs ?? []) {
    if (spec.provenance !== "heuristic" || carried.has(sameFigure(spec))) continue;
    const place = placeOf(spec);
    if (place?.held.size !== 1) continue;
    incoming[Number([...place.held][0])]!.push(spec);
    result.filed++;
  }

  extraction.systemExtractions = slices.map((slice, i) => {
    const specs = kept[i]!;
    const have = new Set(specs.map(sameFigure));
    for (const spec of incoming[i]!)
      if (!have.has(sameFigure(spec))) {
        have.add(sameFigure(spec));
        specs.push(spec);
      }
    return { ...slice, specs };
  });
  return result;
}

/** One figure, whoever read it: the same attribute and value in the same quote. */
const sameFigure = (s: ExtractedSpec) =>
  JSON.stringify([s.key, String(s.value), s.unit ?? "", s.evidence ?? s.raw ?? ""]);

import { textLanguage } from "@/entities/drone/audit";
import { quoteSpans, systemRegions, systemsHolding } from "@/entities/drone/system-regions";
import type { EvalFixture } from "./evaluation-types";

/**
 * The region rule measured on its own, with no model (step 2 of docs/plans/two-step-extraction.md):
 * on the posts whose answers say which system each figure belongs to, where does the sentence that
 * states it stand? This is the ceiling of filing by region: no model can file correctly a figure
 * the rule puts elsewhere. Pure.
 */

export interface RegionTally {
  posts: number;
  figures: number;
  /** The sentence lies in the expected system's region. */
  right: number;
  /**
   * Of `right`, those whose sentence another system's region holds too: filing by region leaves
   * the figure where the model put it, so the rule decides only `right - shared` on its own.
   */
  shared: number;
  /** It lies only in other systems' regions: filed by region, the figure would be filed falsely. */
  wrongOnly: number;
  /** It lies in no region: re-quoted or lost, a miss. */
  none: number;
  /** The sentence is not in the post as written (an answer to fix, not a rule to blame). */
  unlocated: number;
}

export interface RegionMeasure {
  all: RegionTally;
  byLanguage: Record<string, RegionTally>;
  /** Posts with a line that looks like a heading or a spec table ("Range: 40 km"). */
  structured: RegionTally;
}

/** The bars a rule must clear on multi-system posts before anything is built on it. */
export const REGION_BARS = { minRight: 0.9, maxWrongOnly: 0.05, minPosts: 20 } as const;

const empty = (): RegionTally => ({
  posts: 0,
  figures: 0,
  right: 0,
  shared: 0,
  wrongOnly: 0,
  none: 0,
  unlocated: 0,
});

const STRUCTURED = /^\s*[\p{L} ()/-]{2,40}:\s*~?\d/mu;

/** The fixtures this measures: several expected systems, and figures that say whose they are. */
export const perSystemFixtures = (fixtures: readonly EvalFixture[]) =>
  fixtures.filter(
    (f) =>
      (f.expectNames?.length ?? 0) + (f.otherNames?.length ?? 0) > 1 &&
      f.expect.some((e) => e.system && e.sentence),
  );

export function measureRegions(fixtures: readonly EvalFixture[]): RegionMeasure {
  const out: RegionMeasure = { all: empty(), byLanguage: {}, structured: empty() };
  for (const fx of perSystemFixtures(fixtures)) {
    const systems = [...(fx.expectNames ?? []), ...(fx.otherNames ?? [])].map((name) => ({
      name,
      names: [name, ...(fx.nameAliases?.[name] ?? [])],
    }));
    const regions = systemRegions(fx.text, systems);
    const tallies = [
      out.all,
      (out.byLanguage[textLanguage(fx.text)] ??= empty()),
      ...(STRUCTURED.test(fx.text) ? [out.structured] : []),
    ];
    for (const t of tallies) t.posts++;
    for (const e of fx.expect) {
      if (!e.system || !e.sentence) continue;
      const spans = quoteSpans(fx.text, e.sentence);
      const held = systemsHolding(regions, spans).systems;
      const kind: keyof RegionTally = !spans.length
        ? "unlocated"
        : held.has(e.system)
          ? "right"
          : held.size
            ? "wrongOnly"
            : "none";
      for (const t of tallies) {
        t.figures++;
        t[kind]++;
        if (kind === "right" && held.size > 1) t.shared++;
      }
    }
  }
  return out;
}

/** Whether a tally clears the bars, or "too few to tell" under the minimum of posts. */
export function regionVerdict(t: RegionTally): "clears" | "fails" | "too few to tell" {
  if (t.posts < REGION_BARS.minPosts) return "too few to tell";
  const located = t.figures - t.unlocated;
  if (!located) return "too few to tell";
  return t.right / located >= REGION_BARS.minRight &&
    t.wrongOnly / located <= REGION_BARS.maxWrongOnly
    ? "clears"
    : "fails";
}

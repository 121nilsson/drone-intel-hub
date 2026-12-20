/**
 * The region rule measured on the git corpus without a model (step 2 of
 * docs/plans/two-step-extraction.md): of the expected figures on multi-system posts, how many
 * stand in their own system's region, how many only in another's, and how many in none; overall,
 * per language and on posts with a heading or spec table. Writes nothing.
 *
 *   npx tsx scripts/region-measure.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import {
  REGION_BARS,
  measureRegions,
  regionVerdict,
  type RegionTally,
} from "@/shared/infra/evaluation/region-measure";

const fixtures = ["eval-corpus.json", "eval-multi.json"].flatMap(
  (f) =>
    JSON.parse(
      readFileSync(resolve(process.cwd(), "src/test/fixtures", f), "utf8"),
    ) as EvalFixture[],
);
const m = measureRegions(fixtures);
const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)} %` : "-");
const row = (label: string, t: RegionTally) => {
  const located = t.figures - t.unlocated;
  console.log(
    `${label.padEnd(12)} posts ${String(t.posts).padStart(3)}  figures ${String(t.figures).padStart(4)}  ` +
      `right ${pct(t.right, located).padStart(7)}  other only ${pct(t.wrongOnly, located).padStart(7)}  ` +
      `(alone ${pct(t.right - t.shared, located).padStart(7)})  ` +
      `none ${pct(t.none, located).padStart(7)}  unlocated ${t.unlocated}  ${regionVerdict(t)}`,
  );
};
console.log(
  `bars: right >= ${REGION_BARS.minRight * 100} %, other only <= ${REGION_BARS.maxWrongOnly * 100} %, at least ${REGION_BARS.minPosts} posts`,
);
row("all", m.all);
for (const [lang, t] of Object.entries(m.byLanguage)) row(lang, t);
row("structured", m.structured);

/**
 * Variant A of docs/plans/two-step-extraction.md against today's chain, on the git corpus, read
 * once per post through the probes' pieces and graded twice (src/shared/infra/evaluation/
 * variant-compare.server.ts). Writes nothing but the probe token count; stops at the probes'
 * daily ceiling. Run it on the server, where the database and the provider keys are:
 *
 *   npx tsx --env-file=.env.local scripts/variant-compare.ts [--limit 20] [--multi]
 *
 * The condition for A to land as pipeline /4: at least 20 paired multi-system posts, no more
 * wrong checks on all posts, the attribution sign test better at p <= 0.05, and figure recall
 * within 5 points of the single call's.
 */
import {
  compareRegionFiling,
  type VariantTally,
} from "@/shared/infra/evaluation/variant-compare.server";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const limit = arg("--limit") ? Number(arg("--limit")) : undefined;
const r = await compareRegionFiling({
  ...(limit ? { limit } : {}),
  multiOnly: process.argv.includes("--multi"),
});
const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)} %` : "-");
const row = (label: string, t: VariantTally) => {
  console.log(
    `${label.padEnd(8)} posts ${t.posts}  checks ${t.checks}  ok ${t.ok}  wrong ${t.wrong}  missed ${t.missed}  ` +
      `recall ${pct(t.recall.ok, t.recall.of)} (${t.recall.ok}/${t.recall.of})`,
  );
  for (const [k, v] of Object.entries(t.byKind))
    console.log(`         ${k.padEnd(11)} ok ${v.ok}  wrong ${v.wrong}  missed ${v.missed}`);
};
console.log(r.reason);
console.log(`read ${r.read} (multi-system ${r.multi}), failed ${r.failed}`);
row("single", r.tallies.single);
row("regions", r.tallies.regions);
const g = r.tallies.regions.regions;
console.log(
  `region test: moved ${g.moved}  dropped ${g.dropped}  unplaced ${g.unplaced}  filed ${g.filed}`,
);
const fmt = (p: { better: number; worse: number; p: number }) =>
  `better on ${p.better} posts, worse on ${p.worse}, p = ${p.p.toFixed(3)}`;
console.log(`all checks:  ${fmt(r.all)}`);
console.log(`attribution: ${fmt(r.attribution)}`);
console.log(`tokens: input ${r.tokens.input}, output ${r.tokens.output}`);
const s = r.tallies.single;
const recallDrop =
  (s.recall.of ? s.recall.ok / s.recall.of : 0) -
  (g && r.tallies.regions.recall.of
    ? r.tallies.regions.recall.ok / r.tallies.regions.recall.of
    : 0);
const verdict =
  r.multi < 20
    ? "too few to tell (under 20 multi-system posts)"
    : r.tallies.regions.wrong <= s.wrong &&
        r.attribution.better > r.attribution.worse &&
        r.attribution.p <= 0.05 &&
        recallDrop <= 0.05
      ? "meets the condition"
      : "does not meet the condition";
console.log(`variant A: ${verdict}`);
process.exit(0);

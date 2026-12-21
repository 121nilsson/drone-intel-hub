/**
 * The multi-system probe posts: two answer keys,
 * written independently from the post texts alone by two agents that build no variant, joined so
 * that only what both gave is kept. Writes `src/test/fixtures/eval-multi.json`.
 *
 *   npx tsx scripts/probe-answers-merge.ts [--exclude ids.txt] <posts.json> <a.json> <b.json> [...pairs]
 *
 * Arguments after the first come in pairs (A, B) of answer files over the same posts. `--exclude`
 * names posts (one source id a line) left out: every post the verifier audit has drawn
 * (`select distinct source_id from verification_audit`), so nothing that learns from the probes
 * reads a post the audit scores, the human seed set's included.
 *
 * Kept:
 *  - a system both named (a shared name key over name and aliases, `phoneticKey`);
 *  - a figure both gave for the same system, with the same semantic key, the same value in
 *    canonical units (within 1 %), and quoting overlapping text of the post;
 *  - a post with at least two agreed systems and at least one agreed figure.
 * A system only one of them listed is left out, as is a figure only one gave or that they filed
 * under different systems. `expectNames` are the agreed systems that carry an agreed figure;
 * `otherNames` the agreed systems that carry none.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { mentionsName, phoneticKey } from "@/entities/drone/name-key";
import { fold } from "@/entities/drone/verification-evidence";
import { canonicalUnitForSemantic } from "@/entities/normalization/semantic";
import { normalizeQuantity, rebaseQuantity } from "@/entities/normalization/units";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";

interface Post {
  id: string;
  source: string;
  lang: string;
  text: string;
}
interface Figure {
  system: string;
  semantic: string;
  value: number;
  unit: string;
  sentence: string;
}
interface Answer {
  id: string;
  systems: { name: string; aliases?: string[] }[];
  figures: Figure[];
}

const read = <T>(p: string) => JSON.parse(readFileSync(resolve(p), "utf8")) as T;
const argv = process.argv.slice(2);
const ex = argv.indexOf("--exclude");
const excluded = new Set(
  ex >= 0
    ? readFileSync(resolve(argv.splice(ex, 2)[1]!), "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
    : [],
);
const [postsFile, ...answerFiles] = argv;
if (!postsFile || answerFiles.length < 2 || answerFiles.length % 2)
  throw new Error(
    "usage: probe-answers-merge.ts <posts.json> <a.json> <b.json> [<a.json> <b.json>]",
  );
const posts = new Map(read<Post[]>(postsFile).map((p) => [p.id, p]));
const answers = (files: string[]) =>
  new Map(files.flatMap((f) => read<Answer[]>(f)).map((a) => [a.id, a]));
const A = answers(answerFiles.filter((_, i) => i % 2 === 0));
const B = answers(answerFiles.filter((_, i) => i % 2 === 1));

const keys = (s: { name: string; aliases?: string[] }) =>
  new Set([s.name, ...(s.aliases ?? [])].map(phoneticKey).filter(Boolean));

/** A figure in canonical units, or undefined when its unit cannot be read. */
function canonical(f: Figure): { value: number; unit?: string } | undefined {
  if (f.unit === "count") return { value: f.value };
  if (f.unit === "t") return { value: f.value * 1000, unit: "kg" };
  let q = normalizeQuantity(`${f.value} ${f.unit}`, { semantic: f.semantic });
  const target = canonicalUnitForSemantic(f.semantic);
  if (q && target) q = rebaseQuantity(q, target);
  if (q?.canonicalValue === undefined) return undefined;
  return {
    value: Number(q.canonicalValue.toPrecision(6)),
    ...(q.canonicalUnit ? { unit: q.canonicalUnit } : {}),
  };
}
const close = (a: number, b: number) =>
  Math.abs(a - b) <= 0.01 * Math.max(Math.abs(a), Math.abs(b));
/** Whether the two quotes share text of the post, matched the way the evidence brake matches. */
const overlaps = (text: string, a: string, b: string) => {
  const post = fold(text);
  const spans = (quote: string) => {
    const q = fold(quote);
    const out: [number, number][] = [];
    for (let i = post.indexOf(q); q && i >= 0; i = post.indexOf(q, i + 1))
      out.push([i, i + q.length]);
    return out;
  };
  return spans(a).some(([s, e]) => spans(b).some(([t, f]) => s < f && t < e));
};

const out: EvalFixture[] = [];
const tally = {
  posts: 0,
  kept: 0,
  figuresA: 0,
  figuresB: 0,
  agreed: 0,
  systemsA: 0,
  systemsB: 0,
  systemsAgreed: 0,
};
for (const [id, post] of posts) {
  const a = A.get(id);
  const b = B.get(id);
  if (!a || !b || excluded.has(id)) continue;
  tally.posts++;
  tally.figuresA += a.figures.length;
  tally.figuresB += b.figures.length;
  tally.systemsA += a.systems.length;
  tally.systemsB += b.systems.length;
  // Each of A's systems with the B system it shares a name key with (one at most), and every
  // name either of them wrote it as that the post itself uses.
  const pairs = new Map<string, string>();
  const aliases: Record<string, string[]> = {};
  for (const sa of a.systems) {
    const ka = keys(sa);
    const sb = b.systems.find((s) => [...keys(s)].some((k) => ka.has(k)));
    if (!sb || [...pairs.values()].includes(sb.name)) continue;
    pairs.set(sa.name, sb.name);
    const also = [...new Set([...(sa.aliases ?? []), sb.name, ...(sb.aliases ?? [])])].filter(
      (n) => n !== sa.name && n.trim().length > 1 && mentionsName(post.text, n),
    );
    if (also.length) aliases[sa.name] = also;
  }
  tally.systemsAgreed += pairs.size;
  const agreed: EvalFixture["expect"] = [];
  for (const fa of a.figures) {
    const bName = pairs.get(fa.system);
    const ca = canonical(fa);
    if (!bName || !ca) continue;
    const match = b.figures.find((fb) => {
      const cb = canonical(fb);
      return (
        fb.system === bName &&
        fb.semantic === fa.semantic &&
        !!cb &&
        (cb.unit ?? "") === (ca.unit ?? "") &&
        close(cb.value, ca.value) &&
        overlaps(post.text, fa.sentence, fb.sentence)
      );
    });
    if (!match) continue;
    if (
      agreed.some(
        (e) => e.system === fa.system && e.semantic === fa.semantic && e.value === ca.value,
      )
    )
      continue;
    // The shorter of the two quotes: the narrower claim about where the figure stands.
    const sentence = fa.sentence.length <= match.sentence.length ? fa.sentence : match.sentence;
    agreed.push({
      semantic: fa.semantic,
      value: ca.value,
      ...(ca.unit ? { unit: ca.unit } : {}),
      system: fa.system,
      sentence,
    });
  }
  const withFigures = [...new Set(agreed.map((e) => e.system!))];
  const others = [...pairs.keys()].filter((n) => !withFigures.includes(n));
  if (pairs.size < 2 || !agreed.length) continue;
  tally.kept++;
  tally.agreed += agreed.length;
  out.push({
    id: `multi-${id}`,
    source: post.source,
    text: post.text,
    expect: agreed,
    expectNames: withFigures,
    ...(others.length ? { otherNames: others } : {}),
    ...(Object.keys(aliases).length ? { nameAliases: aliases } : {}),
  });
}
const file = resolve(process.cwd(), "src/test/fixtures/eval-multi.json");
writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(tally));
console.log(`wrote ${out.length} posts to ${file}`);

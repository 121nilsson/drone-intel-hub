import { describe, expect, it } from "vitest";
import { convert } from "@/entities/normalization/units";
import { extractFacts } from "@/shared/infra/heuristics/facts";
import fixtures from "./fixtures/heuristic-language-posts.json";

/**
 * The heuristic on real English, Russian and Ukrainian sentences, scored per language. The posts
 * were drawn at random from those with a measurement in them and labelled by reading them, before
 * the vocabulary was changed; no label comes from the catalogue or from the heuristic's own
 * output. Posts with nothing to read stay in: a figure read there is a wrong one. The ids ru-35
 * and ru-40 are not in use.
 *
 * `expect` is "key=value unit", with "a|b" where either key is a right reading. A post that gives
 * a figure in two units is labelled once, in the first; its rounded conversion ("60 kilometers
 * (37 miles)") is the same figure, so another unit may differ by 2%. The floors are
 * what the code reads today: raise them when it reads more, never lower them to pass.
 */
const FLOOR = {
  en: { found: 19, wrong: 2 },
  ru: { found: 23, wrong: 0 },
  uk: { found: 39, wrong: 1 },
} as const;

const LABEL = /^([a-z_|]+)=([\d.]+)(.+)$/;

function score(lang: string) {
  const found: string[] = [];
  const missed: string[] = [];
  const wrong: string[] = [];
  for (const f of fixtures.filter((x) => x.lang === lang)) {
    const read = extractFacts(f.text).specs.filter((s) => typeof s.value === "number" && s.unit);
    const used = new Set<number>();
    const says = (s: (typeof read)[number], label: string) => {
      const [, keys, value, unit] = LABEL.exec(label)!;
      if (!keys!.split("|").includes(s.key)) return false;
      const v = s.unit === unit ? Number(s.value) : convert(Number(s.value), s.unit!, unit!);
      const slack = s.unit === unit ? 1e-6 : 0.02 * Number(value);
      return v !== undefined && Math.abs(v - Number(value)) <= slack;
    };
    for (const label of f.expect) {
      const at = read.findIndex((s, i) => !used.has(i) && says(s, label));
      if (at < 0) missed.push(`${f.id} ${label}`);
      else {
        used.add(at);
        found.push(`${f.id} ${label}`);
      }
    }
    read.forEach((s, i) => {
      // A figure the post states twice is read twice; only one no label states is wrong.
      if (!used.has(i) && !f.expect.some((label) => says(s, label)))
        wrong.push(`${f.id} ${s.key}=${s.value}${s.unit}`);
    });
  }
  return { found, missed, wrong };
}

describe("heuristic on labelled posts", () => {
  for (const lang of ["en", "ru", "uk"] as const)
    it(`${lang}: reads at least as many figures as before, and no more wrong ones`, () => {
      const { found, missed, wrong } = score(lang);
      const report = `found ${found.length}\nmissed:\n${missed.join("\n")}\nwrong:\n${wrong.join("\n")}`;
      expect(found.length, report).toBeGreaterThanOrEqual(FLOOR[lang].found);
      expect(wrong.length, report).toBeLessThanOrEqual(FLOOR[lang].wrong);
    });
});

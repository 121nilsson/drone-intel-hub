import { convert, normalizeQuantity } from "@/entities/normalization/units";
import { claimCounts, claimGrade, correctedPoint } from "./claim-review";
import { consensus, rawPoint } from "./consensus";
import type { FigureStanding } from "./capabilities";
import type { Drone, SpecAttribute, SpecClaim } from "./types";

/**
 * The stored brief as the dossier may show it. A model wrote it from the evidence of its day, so
 * nothing it says about how firm a figure is gets through: a sentence about that is left out, and
 * every figure it names is looked up among the entry's claims and carries the standing those have
 * now. A line that states a figure the catalogue has ruled out is left out too. Pure.
 */

export interface BriefFigure {
  /** As the brief writes it: "2,000 km". */
  text: string;
  /** The attribute it was found under; absent when no claim states it. */
  label?: string;
  /** "unknown": no claim on the entry states this figure. */
  standing: FigureStanding | "unknown";
  disputed: boolean;
}

export interface BriefLine {
  text: string;
  figures: BriefFigure[];
}

export interface ShownBrief {
  overview: string;
  /** What reports state, the ones with a figure carrying its standing. */
  facts: BriefLine[];
  caveats: string[];
  provenance: string[];
  /** Lines left out: they say how firm a figure is, or state one that was ruled out. */
  leftOut: number;
}

/** Words a sentence uses to say how firm something is: the catalogue's answer, not the brief's. */
const STANDING =
  /\b(?:un)?(?:confirm|verif|corroborat|substantiat)\w*|\bconfidence\b|\b(?:single|one|only)\b[^.;]{0,40}\b(?:sourced?|report|article|outlet)\b|\battribut(?:ed|ion)\b|\bdisputed?\b|\bconsensus\b/i;

const NUMBER =
  /(?<![\p{L}\p{N}.,]|\p{L}[-‑–])\d[\d,.\u00a0\u202f]*(?:\s?(?:-|–|to|and)\s?\d[\d,.]*)?/gu;

interface Quantity {
  text: string;
  /** Its ends in the canonical unit: one for a point, two for a range. */
  values: number[];
  unit: string;
}

/** Every measured quantity a text states, with the words it is stated in. */
function quantitiesIn(text: string): Quantity[] {
  const out: Quantity[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const number = m[0].replace(/[.,]+$/, "");
    const mach = /\bmach\s$/i.test(text.slice(0, m.index)) ? "Mach " : "";
    const after = text.slice(m.index + number.length).replace(/^[-‑]/, " ");
    const words = after.match(/^\s?[^\s]+(?:[\s-][^\s]+){0,2}/)?.[0].split(/(?<=\S)[\s-]+/) ?? [];
    const tries = [
      ...(mach ? [mach + number] : []),
      ...words.map(
        (_, i) =>
          number +
          " " +
          words
            .slice(0, i + 1)
            .join(" ")
            .trim(),
      ),
    ];
    for (const said of tries) {
      const q = normalizeQuantity(said);
      if (!q?.canonicalUnit) continue;
      const ends = [q.range?.min, q.range?.max].filter((v): v is number => v !== undefined);
      const values = q.canonicalValue !== undefined ? [q.canonicalValue] : ends;
      if (values.length)
        out.push({ text: said.replace(/[.,;:)]+$/, ""), values, unit: q.canonicalUnit });
      break;
    }
  }
  return out;
}

/** The numbers a claim gives, with their unit. */
function claimValues(spec: SpecAttribute, claim: SpecClaim): { value: number; unit: string }[] {
  const point = correctedPoint(claim) ?? rawPoint(spec, claim);
  if (point) return point.unit ? [{ value: point.value, unit: point.unit }] : [];
  const n = claim.normalized;
  const unit = n?.canonicalUnit;
  if (!unit) return [];
  return [n.range?.min, n.range?.max].flatMap((value) =>
    value === undefined ? [] : [{ value, unit }],
  );
}

/** A brief rounds what it converts: "six miles, about 9.7 km". */
const near = (a: number, b: number) => Math.abs(a - b) <= 0.015 * Math.max(Math.abs(a), 1e-9);

interface Match {
  spec: SpecAttribute;
  claim: SpecClaim;
}

function statedBy(q: Quantity, specs: readonly SpecAttribute[]): Match[] {
  return specs.flatMap((spec) =>
    spec.claims
      .filter((claim) => {
        const given = claimValues(spec, claim);
        return q.values.every((v) =>
          given.some((g) => {
            const same = g.unit === q.unit ? v : convert(v, q.unit, g.unit);
            return same !== undefined && near(g.value, same);
          }),
        );
      })
      .map((claim) => ({ spec, claim })),
  );
}

const words = (s: string) => s.toLowerCase().match(/[\p{L}]{4,}/gu) ?? [];

/** The matches under an attribute the sentence names, when there are any: "range" before "altitude". */
function aboutTheSame(matches: readonly Match[], text: string): readonly Match[] {
  const said = new Set(words(text));
  const named = matches.filter((m) => words(m.spec.label).some((w) => said.has(w)));
  return named.length ? named : matches;
}

function figureOf(text: string, matches: readonly Match[]): BriefFigure | "ruled out" {
  if (!matches.length) return { text, standing: "unknown", disputed: false };
  const counted = matches.filter((m) => claimCounts(m.claim));
  if (!counted.length) return "ruled out";
  const grades = counted.map((m) => claimGrade(m.claim));
  const lead = counted[Math.max(0, grades.indexOf("confirmed"))]!;
  return {
    text,
    label: lead.spec.label,
    standing: grades.includes("confirmed")
      ? "confirmed"
      : grades.includes("unconfirmed")
        ? "unconfirmed"
        : "unchecked",
    disputed: consensus(lead.spec).disputed,
  };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Values in words ("GPS", "two-stroke engine") the text repeats, one per attribute. A word that was
 * ruled out only counts against a line that names its attribute too: "jet" says little by itself.
 */
function wordingsIn(text: string, specs: readonly SpecAttribute[]): (BriefFigure | "ruled out")[] {
  const said = new Set(words(text));
  return specs.flatMap((spec) => {
    const stated = spec.claims.flatMap((claim) => {
      const value = String(claim.value).trim();
      if (/\d/.test(value) || value.length < 3) return [];
      const whole = new RegExp(`(?<![\\p{L}\\p{N}])${escape(value)}(?![\\p{L}\\p{N}])`, "iu");
      return whole.test(text) ? [{ spec, claim, value }] : [];
    });
    if (!stated.length) return [];
    const longest = stated.reduce((x, y) => (y.value.length > x.value.length ? y : x)).value;
    const figure = figureOf(longest, stated);
    if (figure === "ruled out" && !words(spec.label).some((w) => said.has(w))) return [];
    return [figure];
  });
}

/** A line with the standing of each figure in it, or undefined when it may not be shown. */
export function briefLine(text: string, specs: readonly SpecAttribute[]): BriefLine | undefined {
  if (STANDING.test(text)) return undefined;
  const figures: BriefFigure[] = [];
  for (const q of quantitiesIn(text)) {
    const figure = figureOf(q.text, aboutTheSame(statedBy(q, specs), text));
    if (figure === "ruled out") return undefined;
    // "by 2030", "within 10 years": a time that is no figure of the system is only wording.
    if (figure.standing === "unknown" && q.unit === "min") continue;
    if (!figures.some((f) => f.text === figure.text)) figures.push(figure);
  }
  for (const figure of wordingsIn(text, specs)) {
    if (figure === "ruled out") return undefined;
    if (!figures.some((f) => f.text.toLowerCase() === figure.text.toLowerCase()))
      figures.push(figure);
  }
  return { text, figures };
}

const sentences = (text: string) => text.split(/(?<=[.!?][*"”')]*)\s+(?=[\p{Lu}"“'*(])/u);

export function shownBrief(
  brief: NonNullable<Drone["llmBrief"]>,
  specs: readonly SpecAttribute[],
): ShownBrief {
  let leftOut = 0;
  const facts: BriefLine[] = [];
  const read = (text: string) => {
    const line = briefLine(text, specs);
    if (!line) leftOut++;
    return line;
  };
  const overview = brief.overview
    .split(/\r?\n/)
    .map((row) =>
      sentences(row)
        .filter((s) => {
          if (!s.trim()) return true;
          const plain = s.replace(/\*+|^\s*[-•#]+\s+/g, "").trim();
          const line = read(plain);
          if (line?.figures.length) facts.push(line);
          return line && !line.figures.length;
        })
        .join(" "),
    )
    // A dropped sentence can take one end of a bold passage with it.
    .map((row) => ((row.match(/\*\*/g)?.length ?? 0) % 2 ? row.replaceAll("**", "") : row))
    .join("\n")
    .trim();
  for (const item of brief.verified) {
    const line = read(item.replace(/\*+/g, ""));
    if (line) facts.push(line);
  }
  // A caveat about a figure is the catalogue's to give; one about anything else stays.
  const caveats = brief.caveats.filter((item) => {
    const line = briefLine(item, specs);
    if (line && !line.figures.length) return true;
    leftOut++;
    return false;
  });
  return { overview, facts, caveats, provenance: brief.provenance, leftOut };
}

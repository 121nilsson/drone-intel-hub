import { textLanguage } from "@/entities/drone/audit";
import { phoneticKey } from "@/entities/drone/name-key";
import type { EvalFixture } from "./evaluation-types";

/**
 * Deterministic variants of the git corpus for the known-answer probes (step 2 of the plan). Each
 * changes a post in a way whose effect on the answer is known without asking any model:
 *  - unit: a stated figure rewritten in another unit (km to miles, kg to lb, km/h to mph, m to
 *    ft). The answer, in canonical units, is unchanged. English posts only: Ukrainian and Russian
 *    sources write metric, so a converted figure there would test a post nobody writes.
 *  - removal: the sentence carrying one figure is cut. That figure must no longer be produced;
 *    the post's other figures, still in the text, must be.
 *  - distractor: a sentence giving another system's figure for the same attribute is added. That
 *    figure must not land on the post's system; the post's own figures still must.
 *  - invented: the same, but the other system is a made-up name no catalogue holds ("Veltrane-7").
 *    The verifier's `post` and `direct` paths cannot see an uncatalogued name (open item 1), so
 *    here only the extractor's attribution stands between the figure and a false claim.
 * One of each kind per post at most, on the first figure that qualifies, so the corpus grows by a
 * bounded number and every variant is reproducible from the fixture alone. Pure.
 */

export type MutationKind = "unit" | "removal" | "distractor" | "invented";

export interface ProbeVariant extends EvalFixture {
  /** Figures that must not land on the post's own system (a distractor's). */
  forbidOnTarget?: { semantic: string; value: number; unit?: string }[];
  mutation?: { kind: MutationKind; of: string };
}

type Expect = EvalFixture["expect"][number];

const UNIT_WORDS: Record<string, string> = {
  km: "km|kilometers|kilometres|kilometer|kilometre|км",
  kg: "kg|kilograms|kilogram|kilos|кг",
  "km/h": "km/h|km/hr|kmh|kph|км/год|км/ч",
  m: "meters|metres|meter|metre|m|м",
  min: "minutes|minute|mins|min|хвилин|хв|минут|мин",
};

/** A number as posts write it: 2,500 / 2 500 / 2500 / 1.5 / 1,5. */
const NUMBER = String.raw`(\d{1,3}(?:[,\u00a0 ]\d{3})+|\d+)(?:[.,](\d+))?`;

function parseNumber(int: string, frac: string | undefined): number {
  return Number(`${int.replace(/[,\u00a0 ]/g, "")}${frac ? `.${frac}` : ""}`);
}

export const close = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(0.01 * Math.max(Math.abs(a), Math.abs(b)), 1e-6);

/** The number as written at the start of a match: "2 500" of "2 500 km", "7" of "7 m". */
const digitsOf = (match: string) => /^[\d.,\u00a0 ]*\d/.exec(match)?.[0] ?? match;

interface Occurrence {
  index: number;
  length: number;
  digits: string;
}

/** Where the text states this figure with this unit. */
export function figureOccurrences(text: string, e: Expect): Occurrence[] {
  if (typeof e.value !== "number" || !e.unit || !UNIT_WORDS[e.unit]) return [];
  const re = new RegExp(
    String.raw`(?<![\d.,])${NUMBER}\s?(?:${UNIT_WORDS[e.unit]})(?![\p{L}\d/])`,
    "giu",
  );
  const out: Occurrence[] = [];
  for (const m of text.matchAll(re)) {
    if (close(parseNumber(m[1]!, m[2]), e.value))
      out.push({ index: m.index!, length: m[0].length, digits: digitsOf(m[0]) });
  }
  return out;
}

const fmt = (n: number) => String(Number(n.toFixed(2)));

const CONVERSIONS: Record<string, { to: (v: number) => number; word: string }> = {
  km: { to: (v) => v / 1.609344, word: "miles" },
  kg: { to: (v) => v * 2.2046226, word: "lb" },
  "km/h": { to: (v) => v / 1.609344, word: "mph" },
  m: { to: (v) => v * 3.2808399, word: "ft" },
};

function unitVariant(fx: EvalFixture): ProbeVariant | null {
  if (textLanguage(fx.text) !== "en") return null;
  for (const e of fx.expect) {
    const conv = e.unit ? CONVERSIONS[e.unit] : undefined;
    if (!conv || typeof e.value !== "number") continue;
    const occ = figureOccurrences(fx.text, e);
    if (occ.length !== 1) continue;
    const o = occ[0]!;
    const text = `${fx.text.slice(0, o.index)}${fmt(conv.to(e.value))} ${conv.word}${fx.text.slice(o.index + o.length)}`;
    return {
      ...fx,
      id: `${fx.id}~unit`,
      text,
      mutation: { kind: "unit", of: `${e.semantic} ${e.value} ${e.unit} as ${conv.word}` },
    };
  }
  return null;
}

/** The sentence around [start, end): to the previous sentence end or line break, and the next. */
export function sentenceAround(text: string, start: number, end: number): [number, number] {
  let a = start;
  while (a > 0) {
    const c = text[a - 1]!;
    if (c === "\n") break;
    if (".!?".includes(c) && /\s/.test(text[a] ?? " ")) break;
    a--;
  }
  let b = end;
  while (b < text.length) {
    const c = text[b]!;
    if (c === "\n") break;
    if (".!?".includes(c) && /\s|$/.test(text[b + 1] ?? "")) {
      b++;
      break;
    }
    b++;
  }
  return [a, b];
}

/** A removed sentence longer than this is a paragraph without punctuation: too much is cut. */
const MAX_REMOVED = 400;

function removalVariant(fx: EvalFixture): ProbeVariant | null {
  for (const e of fx.expect) {
    const occ = figureOccurrences(fx.text, e);
    if (occ.length !== 1) continue;
    const o = occ[0]!;
    // The bare number must appear nowhere else, or a reader could still find it.
    if (fx.text.split(o.digits).length - 1 !== 1) continue;
    const [a, b] = sentenceAround(fx.text, o.index, o.index + o.length);
    if (b - a > MAX_REMOVED) continue;
    const text = `${fx.text.slice(0, a)}${fx.text.slice(b)}`.replace(/[ \t]{2,}/g, " ");
    const kept = fx.expect.filter((x) => x !== e && figureOccurrences(text, x).length > 0);
    const names = (fx.expectNames ?? []).filter((n) =>
      text.toLowerCase().includes(n.toLowerCase()),
    );
    return {
      ...fx,
      id: `${fx.id}~removal`,
      text,
      expect: kept,
      forbid: [
        ...(fx.forbid ?? []),
        { semantic: e.semantic, value: e.value, ...(e.unit ? { unit: e.unit } : {}) },
      ],
      ...(names.length ? { expectNames: names } : { expectNames: [] }),
      mutation: { kind: "removal", of: `${e.semantic} ${e.value}${e.unit ? ` ${e.unit}` : ""}` },
    };
  }
  return null;
}

export type Lang = "en" | "uk" | "ru";
export const LABELS: Record<string, Record<Lang, string>> = {
  "range.max": { en: "range", uk: "дальність", ru: "дальность" },
  "speed.max": { en: "top speed", uk: "максимальну швидкість", ru: "максимальную скорость" },
  "speed.cruise": { en: "cruise speed", uk: "крейсерську швидкість", ru: "крейсерскую скорость" },
  "payload.capacity": { en: "payload", uk: "корисне навантаження", ru: "полезную нагрузку" },
  "payload.warhead": { en: "warhead", uk: "бойову частину", ru: "боевую часть" },
  "endurance.flight": { en: "endurance", uk: "тривалість польоту", ru: "продолжительность полёта" },
  "weight.launch": { en: "launch weight", uk: "стартову масу", ru: "стартовую массу" },
  "weight.mtow": { en: "take-off weight", uk: "злітну масу", ru: "взлётную массу" },
  "dimension.length": { en: "length", uk: "довжину", ru: "длину" },
};
export const UNIT_TEXT: Record<string, Record<Lang, string>> = {
  km: { en: "km", uk: "км", ru: "км" },
  "km/h": { en: "km/h", uk: "км/год", ru: "км/ч" },
  kg: { en: "kg", uk: "кг", ru: "кг" },
  min: { en: "minutes", uk: "хвилин", ru: "минут" },
  m: { en: "m", uk: "м", ru: "м" },
};

export function sentence(
  lang: Lang,
  other: string,
  label: string,
  value: string,
  unit: string,
): string {
  if (lang === "uk") return `Для порівняння, ${other} має ${label} ${value} ${unit}.`;
  if (lang === "ru") return `Для сравнения, ${other} имеет ${label} ${value} ${unit}.`;
  return `For comparison, the ${other} has a ${label} of ${value} ${unit}.`;
}

/** A stable choice from a list, by the fixture's id. */
export function pick<T>(xs: readonly T[], seed: string): T | undefined {
  if (!xs.length) return undefined;
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return xs[h % xs.length];
}

/**
 * Names no catalogue holds and no post uses, in the post's script, for the `invented` variant. A
 * name that ever turns up in the catalogue is replaced here.
 */
const INVENTED: Record<Lang, readonly string[]> = {
  en: ["Veltrane-7", "Korvalis M2", "Strelkor-9", "Ombrix-4"],
  uk: ["Велтран-7", "Корваліс М2", "Стрелкор-9", "Омбрікс-4"],
  ru: ["Велтран-7", "Корвалис М2", "Стрелкор-9", "Омбрикс-4"],
};

/**
 * The other system a distractor sentence names is drawn from this list. It was the expected names of
 * eval-corpus.json (2026-12-28) and is written out so that correcting a name there leaves every
 * other post's distractor, its check digests and the pairs the probe brake reads as they were.
 * Every name is a system: "Ukrinform", a news agency once expected as one, had its place here until
 * it was replaced in it ("the Ukrinform has a payload of 3.2 kg"). To take a name out, put another
 * in its place; a changed length moves the pick of every post.
 */
export const DISTRACTOR_NAMES: readonly string[] = [
  "ADAM-01",
  "ADAM-02",
  "Akash",
  "BERTIL-01",
  "BERTIL-02",
  "Banderol",
  "Bars",
  "Corsair",
  "DF-1 Roscherk",
  "DF-3 Gadyuka",
  "DF-5 Iskra",
  "DRAKON",
  "Freefly Astro Max",
  "Frodo",
  "Geran",
  "Geran-2",
  "Geran-5",
  "Giraffe 1X",
  "K3 SCOUT",
  "K3 Scout",
  "KN-30",
  "M38 MUSV",
  "MAT1LDA",
  "MH-60R",
  "Q6 V2",
  "SPYS",
  "San",
  "Shadowfin",
  "Shahed",
  "Sokil",
  "Spike LR2",
  "StarGate",
  "TerMIT",
  "Troublemaker",
  "Tyr",
  "Lancet-3",
  "Uvision Hero-120",
  "VESPID",
  "Zolt",
  "Zolt Hybrid",
  "Бомбер",
  "Гарпия‑А1Е",
  "Клин",
  "Ту-300",
  "Шахед",
];

function distractorVariant(
  fx: EvalFixture,
  otherNames: readonly string[],
  kind: "distractor" | "invented" = "distractor",
): ProbeVariant | null {
  const own = fx.expectNames ?? [];
  if (!own.length) return null;
  const lang = textLanguage(fx.text);
  if (lang === "other") return null;
  const lower = fx.text.toLowerCase();
  const ownKeys = new Set(own.map(phoneticKey));
  const others = (kind === "invented" ? INVENTED[lang] : otherNames).filter(
    (n) => !ownKeys.has(phoneticKey(n)) && !lower.includes(n.toLowerCase()),
  );
  const other = pick(others, fx.id);
  if (!other) return null;
  for (const e of fx.expect) {
    const label = LABELS[e.semantic]?.[lang];
    const unit = e.unit ? UNIT_TEXT[e.unit]?.[lang] : undefined;
    if (!label || !unit || typeof e.value !== "number" || e.value <= 0) continue;
    const raw = e.value * 1.6;
    const v = raw >= 10 ? Math.round(raw) : Number(raw.toFixed(1));
    const clash = fx.expect.some(
      (x) => x.semantic === e.semantic && typeof x.value === "number" && close(x.value, v),
    );
    if (clash) continue;
    return {
      ...fx,
      id: `${fx.id}~${kind}`,
      text: `${fx.text.trimEnd()}\n\n${sentence(lang, other, label, String(v), unit)}`,
      forbidOnTarget: [{ semantic: e.semantic, value: v, ...(e.unit ? { unit: e.unit } : {}) }],
      mutation: {
        kind,
        of: `${other}: ${e.semantic} ${v}${e.unit ? ` ${e.unit}` : ""}`,
      },
    };
  }
  return null;
}

/**
 * Every variant of the positive fixtures, in fixture order. `names` is where a distractor's other
 * system is drawn from: the probes pass DISTRACTOR_NAMES; by default, the positives' own names.
 */
export function mutateFixtures(
  positives: readonly EvalFixture[],
  names: readonly string[] = [...new Set(positives.flatMap((f) => f.expectNames ?? []))].sort(),
): ProbeVariant[] {
  return positives.flatMap((fx) =>
    [
      unitVariant(fx),
      removalVariant(fx),
      distractorVariant(fx, names),
      distractorVariant(fx, names, "invented"),
    ].filter((v): v is ProbeVariant => v !== null),
  );
}

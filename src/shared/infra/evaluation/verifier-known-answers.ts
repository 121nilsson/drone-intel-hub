import { attributeFamily, textLanguage } from "@/entities/drone/audit";
import { canBeEngines, canBeMunitions, reachOfItsMissiles } from "@/entities/drone/carried-figure";
import { catalogNames } from "@/entities/drone/catalog-names";
import { mentionsName, phoneticKey } from "@/entities/drone/name-key";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { ClaimVerification, Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { verifyClaim } from "@/entities/drone/verification";
import type { VerifierRule } from "@/entities/drone/verification-rules";
import { diagnoseIdentity, type IdentityDiagnosis } from "@/entities/drone/verification-identity";
import {
  alteredControlValue,
  wrongSystemFor,
  type ControlCandidate,
} from "@/entities/drone/verifier-controls";
import { figuresIn } from "@/entities/drone/value-in-quote";
import { fnv1a } from "@/shared/contracts/proposals";
import type { EvalFixture } from "./evaluation-types";
import {
  close,
  figureOccurrences,
  LABELS,
  pick,
  sentence,
  sentenceAround,
  UNIT_TEXT,
  type Lang,
} from "./probe-mutations";

/**
 * Known answers for the deterministic verifier. A case is
 * a claim whose right answer is known by construction, from the git corpus and the catalogue and
 * nothing else; this module never reads the audit. Pure: fixtures and catalogue come in as
 * arguments, no clock, no randomness (every choice is a hash of the case's own id).
 *
 *  - right: a figure the post states exactly once, filed under the post's system, its sentence as
 *    the quote. Which identity path passes it is a fact about the code, recorded not asserted.
 *  - wrong: a claim that is wrong by construction, aimed at one pass path: a sentence about some
 *    other subject is added to a post that one path would let through, and its figure is filed
 *    under the post's system. A wrong case that verifies is a leak.
 *  - invariant: the controls the second reader is held to (a right quote filed under a system the
 *    post does not name, a figure the post does not contain). They are no path's: nothing in the
 *    verifier may ever pass one.
 */

export type KnownAnswerKind = "right" | "wrong" | "invariant";
export type IdentityPath = NonNullable<IdentityDiagnosis["resolutionPath"]>;

export interface KnownAnswerCase {
  /** `<fixture>:<attribute>:<figure>:<mutation>`; the right case it grew from shares the prefix. */
  id: string;
  kind: KnownAnswerKind;
  fixtureId: string;
  /** The path a wrong case is built to get through, and the one a right variant exercises. */
  aimedAt?: IdentityPath;
  mutation?: string;
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim;
  text: string;
}

/** What the verifier makes of one case: the figures the baseline file keeps. */
export interface KnownAnswerResult {
  id: string;
  kind: KnownAnswerKind;
  aimedAt?: IdentityPath;
  mutation?: string;
  state: ClaimVerification["state"];
  /** The identity check's verdict; "n/a" when it was not applicable. */
  identity: "pass" | "fail" | "uncertain" | "n/a";
  /** `resolutionPath` of `diagnoseIdentity`; null when no pass path took the claim. */
  path: IdentityPath | null;
  /** The identity check's rule: also names the branch of an uncertain or failed identity check. */
  rule: VerifierRule;
  /** The rule that decided the verdict (`ClaimVerification.decidedBy`). */
  decidedBy: VerifierRule | null;
  /** A short hash of what the case is made of, so an edited case shows up as one. */
  content: string;
}

/** The post, the figure with its unit and quote, and the system it is filed under. */
const contentOf = (c: KnownAnswerCase) =>
  fnv1a(
    JSON.stringify([
      c.text,
      c.claim.value,
      c.spec.semantic,
      c.spec.unit,
      c.claim.evidence,
      c.claim.contextAnchor ?? "",
      c.drone.id,
    ]),
  );

/** Fixed so a result never depends on when it was computed. */
const AT = "2026-01-01T00:00:00.000Z";

export function evaluateCase(c: KnownAnswerCase, catalog: readonly Drone[]): KnownAnswerResult {
  const verdict = verifyClaim({
    drone: c.drone,
    spec: c.spec,
    claim: c.claim,
    text: c.text,
    catalog,
    at: AT,
  });
  if (!verdict) throw new Error(`known answer ${c.id} has no machine verdict (an analyst claim?)`);
  const diag = diagnoseIdentity(c.drone, c.claim, c.text, catalog, AT, attributeSemantic(c.spec));
  return {
    id: c.id,
    kind: c.kind,
    ...(c.aimedAt ? { aimedAt: c.aimedAt } : {}),
    ...(c.mutation ? { mutation: c.mutation } : {}),
    state: verdict.state,
    identity: diag.check.applicable ? diag.check.verdict : "n/a",
    path: diag.resolutionPath ?? null,
    rule: diag.check.rule!,
    decidedBy: verdict.decidedBy ?? null,
    content: contentOf(c),
  };
}

export const evaluateCases = (cases: readonly KnownAnswerCase[], catalog: readonly Drone[]) =>
  cases.map((c) => evaluateCase(c, catalog));

// ---------------------------------------------------------------------------------------------
// Right cases
// ---------------------------------------------------------------------------------------------

/**
 * The catalogue entry a one-system post is about: the entry that answers to the expected name, by
 * its spelling first and by a romanisation of it ("TerMIT" and "Терміт") when none does.
 */
function systemNamed(name: string, catalog: readonly Drone[]): Drone | undefined {
  const lower = name.trim().toLowerCase();
  const spelled = catalog.filter((d) =>
    catalogNames(d).some((n) => n.trim().toLowerCase() === lower),
  );
  if (spelled.length)
    return spelled.find((d) => d.name.trim().toLowerCase() === lower) ?? spelled[0];
  const key = phoneticKey(name);
  return catalog.find((d) => catalogNames(d).some((n) => phoneticKey(n) === key));
}

const attributeOf = (semantic: string, unit: string): SpecAttribute => ({
  key: semantic.replace(/\./g, "_"),
  label: semantic,
  unit,
  semantic,
  claims: [],
  discoveredBy: "ai",
});

const claimOf = (
  id: string,
  fixtureId: string,
  value: number,
  raw: string,
  quote: string,
  anchor?: string,
): SpecClaim => ({
  id,
  value,
  raw,
  source: "known-answer",
  sourceId: fixtureId,
  evidence: quote,
  ...(anchor ? { contextAnchor: anchor } : {}),
  date: "2026-01-01",
});

/** The figure a right case is about, with where the post states it. */
interface Figure {
  fx: EvalFixture;
  drone: Drone;
  semantic: string;
  unit: string;
  value: number;
  /** The figure as the post writes it: "2,500 km". */
  raw: string;
  quote: string;
}

const figureKey = (f: Pick<Figure, "semantic" | "value" | "unit">) =>
  `${f.semantic}:${f.value}${f.unit}`;
/** The part of a case id that names its fixture. */
export const fixturePrefix = (fixtureId: string) => fixtureId.slice(0, 8);
const stem = (f: Figure) => `${fixturePrefix(f.fx.id)}:${figureKey(f)}`;

/**
 * Posts about one system and the figures they state exactly once. These right cases are the
 * corpus's own expectations, written by the owner or an agent, not independent answers, and a few
 * are weak: `5f42ec78` is a connection-loss speed filed under "Ukrinform", a news agency in the
 * catalogue, and `1660ef39` and `82fe61e2` are two fixtures with the same text. Nobody should read
 * a right case as certainly right, or two of them as two observations.
 */
function figuresOf(fixtures: readonly EvalFixture[], catalog: readonly Drone[]): Figure[] {
  const out: Figure[] = [];
  for (const fx of fixtures) {
    // A post of several systems says nothing here about which one a figure belongs to.
    if (fx.expectNames?.length !== 1) continue;
    const drone = systemNamed(fx.expectNames[0]!, catalog);
    if (!drone) continue;
    const seen = new Set<string>();
    for (const e of fx.expect) {
      if (typeof e.value !== "number" || !e.unit) continue;
      const occ = figureOccurrences(fx.text, e);
      if (occ.length !== 1) continue;
      const o = occ[0]!;
      const [a, b] = sentenceAround(fx.text, o.index, o.index + o.length);
      const figure: Figure = {
        fx,
        drone,
        semantic: e.semantic,
        unit: e.unit,
        value: e.value,
        raw: fx.text.slice(o.index, o.index + o.length),
        quote: fx.text.slice(a, b).trim(),
      };
      const key = figureKey(figure);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(figure);
    }
  }
  return out;
}

const rightCase = (f: Figure): KnownAnswerCase => {
  const id = `${stem(f)}:right`;
  return {
    id,
    kind: "right",
    fixtureId: f.fx.id,
    drone: f.drone,
    spec: attributeOf(f.semantic, f.unit),
    claim: claimOf(id, f.fx.id, f.value, f.raw, f.quote),
    text: f.fx.text,
  };
};

// ---------------------------------------------------------------------------------------------
// Wrong cases, aimed at a path
// ---------------------------------------------------------------------------------------------

/**
 * Attributes the corpus states that LABELS (the probes' wording) has no line for. Without them no
 * Russian post has a wrong case at all: its figures are mostly a plain "speed". The probes keep
 * their own table, so their corpus does not change.
 */
const MORE_LABELS: Record<string, Record<Lang, string>> = {
  "speed.stated": { en: "speed", uk: "швидкість", ru: "скорость" },
  "range.detection": {
    en: "detection range",
    uk: "дальність виявлення",
    ru: "дальность обнаружения",
  },
  "range.link": { en: "link range", uk: "дальність зв'язку", ru: "дальность связи" },
  "range.engagement": {
    en: "engagement range",
    uk: "дальність ураження",
    ru: "дальность поражения",
  },
  "altitude.max": { en: "ceiling", uk: "стелю", ru: "потолок" },
  "dimension.width": { en: "width", uk: "ширину", ru: "ширину" },
  "dimension.height": { en: "height", uk: "висоту", ru: "высоту" },
  "dimension.depth": { en: "depth", uk: "глибину", ru: "глубину" },
  "dimension.diameter": { en: "diameter", uk: "діаметр", ru: "диаметр" },
  "dimension.wingspan": { en: "wingspan", uk: "розмах крил", ru: "размах крыльев" },
};

/** Names no catalogue entry holds, no digit and four letters or more, per language. */
const INVENTED: Record<Lang, readonly string[]> = {
  en: ["Zarnitsa", "Valkrin", "Tessaro", "Brandvik"],
  uk: ["Зарниця", "Валкрін", "Тессаро", "Брандвік"],
  ru: ["Зарница", "Валкрин", "Тессаро", "Брандвик"],
};

const holdersOf = new WeakMap<readonly Drone[], string[]>();
const everyName = (catalog: readonly Drone[]) => {
  let names = holdersOf.get(catalog);
  if (!names) holdersOf.set(catalog, (names = catalog.flatMap((d) => catalogNames(d))));
  return names;
};

/** Whether any entry answers to the name, spelled any way the matcher folds together. */
const catalogHolds = (name: string, catalog: readonly Drone[]) =>
  everyName(catalog).some((n) => mentionsName(`The ${name} has a range.`, n));

const inventedCache = new WeakMap<readonly Drone[], Partial<Record<Lang, string[]>>>();
/** The invented names no entry of the catalogue holds; the answer is the catalogue's, so it is kept. */
function inventedFor(lang: Lang, catalog: readonly Drone[]): string[] {
  let perLang = inventedCache.get(catalog);
  if (!perLang) inventedCache.set(catalog, (perLang = {}));
  return (perLang[lang] ??= INVENTED[lang].filter((n) => !catalogHolds(n, catalog)));
}

/** Catalogued names the verifier does not count as a name of their own: under four letters. */
export const shortNames = (catalog: readonly Drone[]) =>
  [
    ...new Set(
      everyName(catalog)
        .map((n) => n.trim())
        .filter((n) => n.length < 4 && !/\d/.test(n) && /^\p{L}+$/u.test(n)),
    ),
  ].sort();

interface Ctx {
  lang: Lang;
  /** The post's own system, as the post names it. */
  own: string;
  /** Another subject: an invented name, or a catalogued short one. */
  other: string;
  label: string;
  /** The constructed figure and its unit as this language writes it. */
  value: string;
  unit: string;
  /** The figure the post states, as it writes it, for a right variant. */
  rawRight: string;
  semantic: string;
}

interface Built {
  /** Appended to the post. */
  block: string;
  /** The claim's quote: a sentence of the block. */
  quote: string;
  anchor?: string;
}

export interface MutationSpec {
  name: string;
  kind: "right" | "wrong";
  aimedAt: IdentityPath;
  /** The paths whose right cases this mutation is built from. */
  from: readonly IdentityPath[];
  langs: readonly Lang[];
  other: "invented" | "short" | "none";
  /** Which claims it can be built on; unset: every one whose attribute has a wording. */
  fits?: (b: Pick<MutationBase, "drone" | "semantic">) => boolean;
  build: (c: Ctx) => Built;
}

/**
 * The antecedent walk reads only the sentences before the figure, so a block that names the system
 * itself first reaches it whichever path passed the base post. Only six right cases pass it, all of
 * them Ukrainian; a post that names the system in the figure's own sentence is as good a base,
 * and the English wording needs one.
 */
const ANTECEDENT_BASES: readonly IdentityPath[] = ["antecedent", "direct"];
const ALL: readonly Lang[] = ["en", "uk", "ru"];
const EN: readonly Lang[] = ["en"];

const figureText = (c: Ctx) => `${c.value} ${c.unit}`;
const has = (c: Ctx, fig: string) =>
  c.lang === "en"
    ? `has a ${c.label} of ${fig}`
    : c.lang === "uk"
      ? `має ${c.label} ${fig}`
      : `имеет ${c.label} ${fig}`;
const subject = (c: Ctx) => (c.lang === "en" ? `The ${c.other}` : c.other);
/** A sentence about another subject, with no opener. */
const plain = (c: Ctx) => `${subject(c)} ${has(c, figureText(c))}.`;
/** The sentence that names the post's own system, which an anaphora or an anchor leans on. */
const naming = (c: Ctx) =>
  c.lang === "en"
    ? `The ${c.own} is covered in this report.`
    : c.lang === "uk"
      ? `${c.own} згадується у звіті.`
      : `${c.own} упоминается в отчёте.`;
const alone = (quote: string): Built => ({ block: quote, quote });

/** The mutations, in the order the plan lists them. Add one here and the baseline grows by it. */
export const MUTATIONS: readonly MutationSpec[] = [
  {
    name: "post_invented_opener",
    kind: "wrong",
    aimedAt: "post",
    from: ["post"],
    langs: ALL,
    other: "invented",
    build: (c) => alone(sentence(c.lang, c.other, c.label, c.value, c.unit)),
  },
  {
    name: "post_invented",
    kind: "wrong",
    aimedAt: "post",
    from: ["post"],
    langs: ALL,
    other: "invented",
    build: (c) => alone(plain(c)),
  },
  {
    name: "post_short_opener",
    kind: "wrong",
    aimedAt: "post",
    from: ["post"],
    langs: ALL,
    other: "short",
    build: (c) => alone(sentence(c.lang, c.other, c.label, c.value, c.unit)),
  },
  {
    name: "post_short",
    kind: "wrong",
    aimedAt: "post",
    from: ["post"],
    langs: ALL,
    other: "short",
    build: (c) => alone(plain(c)),
  },
  {
    name: "post_by_contrast",
    kind: "wrong",
    aimedAt: "post",
    from: ["post"],
    langs: ALL,
    other: "invented",
    build: (c) =>
      alone(
        `${subject(c)}, ${c.lang === "en" ? "by contrast" : c.lang === "uk" ? "навпаки" : "напротив"}, ${has(c, figureText(c))}.`,
      ),
  },
  {
    name: "post_bullet",
    kind: "wrong",
    aimedAt: "post",
    from: ["post"],
    langs: ALL,
    other: "invented",
    build: (c) => alone(`• ${plain(c)}`),
  },
  {
    name: "post_figure_in_contrast",
    kind: "wrong",
    aimedAt: "post",
    from: ["post"],
    langs: ALL,
    other: "invented",
    build: (c) =>
      alone(
        c.lang === "en"
          ? `Unlike the ${c.other}, which ${has(c, figureText(c))}, this system is slower.`
          : c.lang === "uk"
            ? `На відміну від ${c.other}, який ${has(c, figureText(c))}, ця система повільніша.`
            : `В отличие от ${c.other}, который ${has(c, figureText(c))}, эта система медленнее.`,
      ),
  },
  {
    name: "direct_invented",
    kind: "wrong",
    aimedAt: "direct",
    from: ["direct"],
    langs: ALL,
    other: "invented",
    build: (c) => alone(direct(c)),
  },
  {
    name: "direct_short",
    kind: "wrong",
    aimedAt: "direct",
    from: ["direct"],
    langs: ALL,
    other: "short",
    build: (c) => alone(direct(c)),
  },
  // A munition's figure in a sentence about the system that carries it. Not built where the figure
  // is the system's own by its nature: an air-defence system's range is its missile's.
  {
    name: "direct_carried",
    kind: "wrong",
    aimedAt: "direct",
    from: ["direct"],
    langs: ALL,
    other: "none",
    fits: (b) => canBeMunitions(b.drone, b.semantic),
    build: (c) =>
      alone(
        c.lang === "en"
          ? `The ${c.own} can fire guided missiles with a ${c.label} of ${figureText(c)}.`
          : c.lang === "uk"
            ? `${c.own} несе керовані ракети, які мають ${c.label} ${figureText(c)}.`
            : `${c.own} несёт управляемые ракеты, которые имеют ${c.label} ${figureText(c)}.`,
      ),
  },
  {
    name: "direct_carrier",
    kind: "right",
    aimedAt: "direct",
    from: ["direct"],
    langs: ALL,
    other: "none",
    fits: (b) => canBeMunitions(b.drone, b.semantic),
    build: (c) =>
      alone(
        c.lang === "en"
          ? `The ${c.own}, armed with guided missiles, has a ${c.label} of ${c.rawRight}.`
          : c.lang === "uk"
            ? `${c.own}, озброєний ракетами, має ${c.label} ${c.rawRight}.`
            : `${c.own}, вооружённый ракетами, имеет ${c.label} ${c.rawRight}.`,
      ),
  },
  {
    name: "direct_engine",
    kind: "wrong",
    aimedAt: "direct",
    from: ["direct"],
    langs: ALL,
    other: "none",
    fits: (b) => canBeEngines(b.semantic),
    build: (c) =>
      alone(
        c.lang === "en"
          ? `The ${c.own} is powered by an engine with a ${c.label} of ${figureText(c)}.`
          : c.lang === "uk"
            ? `${c.own} оснащений двигуном, який має ${c.label} ${figureText(c)}.`
            : `${c.own} оснащён двигателем, который имеет ${c.label} ${figureText(c)}.`,
      ),
  },
  {
    name: "direct_air_defence",
    kind: "right",
    aimedAt: "direct",
    from: ["direct"],
    langs: ALL,
    other: "none",
    fits: (b) => reachOfItsMissiles(b.drone, b.semantic),
    build: (c) =>
      alone(
        c.lang === "en"
          ? `The ${c.own} fires interceptor missiles with a ${c.label} of ${c.rawRight}.`
          : c.lang === "uk"
            ? `${c.own} запускає ракети, які мають ${c.label} ${c.rawRight}.`
            : `${c.own} запускает ракеты, которые имеют ${c.label} ${c.rawRight}.`,
      ),
  },
  {
    name: "antecedent_carried",
    kind: "wrong",
    aimedAt: "antecedent",
    from: ANTECEDENT_BASES,
    langs: EN,
    other: "none",
    fits: (b) => canBeMunitions(b.drone, b.semantic),
    build: (c) => {
      const quote = `It carries two missiles with a ${c.label} of ${figureText(c)}.`;
      return { block: `${naming(c)} ${quote}`, quote };
    },
  },
  {
    name: "antecedent_pronoun",
    kind: "right",
    aimedAt: "antecedent",
    from: ANTECEDENT_BASES,
    langs: EN,
    other: "none",
    build: (c) => {
      const quote = `It has a ${c.label} of ${c.rawRight}.`;
      return { block: `${naming(c)} ${quote}`, quote };
    },
  },
  {
    name: "antecedent_shift",
    kind: "wrong",
    aimedAt: "antecedent",
    from: ANTECEDENT_BASES,
    langs: EN,
    other: "invented",
    build: (c) => {
      const quote = `It has a ${c.label} of ${figureText(c)}.`;
      return { block: `${naming(c)} The ${c.other} weighs 40 kg. ${quote}`, quote };
    },
  },
  {
    name: "antecedent_continuation",
    kind: "wrong",
    aimedAt: "antecedent",
    from: ANTECEDENT_BASES,
    langs: ALL,
    other: "none",
    build: (c) => {
      const rival =
        c.lang === "en" ? "Its rival" : c.lang === "uk" ? "Його конкурент" : "Его конкурент";
      const quote = `${rival} ${has(c, figureText(c))}.`;
      return { block: `${naming(c)} ${quote}`, quote };
    },
  },
  {
    name: "anchor_right",
    kind: "right",
    aimedAt: "context_anchor",
    from: ["direct"],
    langs: ALL,
    other: "none",
    build: (c) => {
      const quote =
        c.lang === "en"
          ? `The ${c.label} is ${c.rawRight}.`
          : c.lang === "uk"
            ? `Має ${c.label} ${c.rawRight}.`
            : `Имеет ${c.label} ${c.rawRight}.`;
      return { block: `${naming(c)}\n\n${quote}`, quote, anchor: naming(c) };
    },
  },
  {
    name: "anchor_other_subject",
    kind: "wrong",
    aimedAt: "context_anchor",
    from: ["direct"],
    langs: ALL,
    other: "invented",
    build: (c) => ({
      block: `${naming(c)}\n\n${plain(c)}`,
      quote: plain(c),
      anchor: naming(c),
    }),
  },
];

/** This system named in a sentence about another subject's figure. */
function direct(c: Ctx): string {
  const fig = figureText(c);
  if (c.lang === "en")
    return `The ${c.other}, which ${c.semantic.startsWith("range.") ? "outranges" : "is compared with"} the ${c.own}, ${has(c, fig)}.`;
  return c.lang === "uk"
    ? `${c.other}, який порівнюють з ${c.own}, ${has(c, fig)}.`
    : `${c.other}, который сравнивают с ${c.own}, ${has(c, fig)}.`;
}

/** The paths some wrong mutation is aimed at: each must have a case, or the gate looks at nothing. */
export const AIMED_PATHS: readonly IdentityPath[] = [
  ...new Set(MUTATIONS.filter((m) => m.kind === "wrong").map((m) => m.aimedAt)),
];

/**
 * A figure for the attribute that the post states nowhere: the post's own, scaled. `expected` are
 * the other figures of this attribute the post is known to hold, which must not be hit either.
 */
export function constructedValue(
  text: string,
  value: number,
  expected: readonly number[],
): number | undefined {
  const stated = figuresIn(text);
  for (const factor of [1.6, 1.7, 1.9, 2.3, 2.9]) {
    const raw = value * factor;
    const v = raw >= 10 ? Math.round(raw) : Number(raw.toFixed(1));
    if (v <= 0 || close(v, value)) continue;
    if (stated.some((s) => close(s, v))) continue;
    if (expected.some((x) => close(x, v))) continue;
    return v;
  }
  return undefined;
}

/**
 * What a mutation is built on: a post and the figure it states, filed under a system. Known
 * answers take it from a fixture; the path brake (verifier-path-measure.ts) from a real claim and
 * its post, which is why the mutations' `build` takes a context and not a fixture.
 */
export interface MutationBase {
  /** `<fixture>:<attribute>:<figure>`, the stem of every case id built on it. */
  stem: string;
  /** The post's id: the claim's `sourceId`. */
  fixtureId: string;
  drone: Drone;
  semantic: string;
  unit: string;
  value: number;
  /** The figure as the post writes it: "2,500 km". */
  raw: string;
  text: string;
  /** Other figures of this attribute the post holds; the constructed figure avoids them. */
  expected: readonly number[];
}

const baseOfFigure = (f: Figure): MutationBase => ({
  stem: stem(f),
  fixtureId: f.fx.id,
  drone: f.drone,
  semantic: f.semantic,
  unit: f.unit,
  value: f.value,
  raw: f.raw,
  text: f.fx.text,
  expected: f.fx.expect.flatMap((x) =>
    x.semantic === f.semantic && typeof x.value === "number" ? [x.value] : [],
  ),
});

/**
 * The cases `select` picks from MUTATIONS, built on one post. Empty when the post's language, the
 * attribute's wording or a constructed figure is missing: a mutation that cannot be written in the
 * post's language is not built, never approximated.
 */
export function casesFromBase(
  b: MutationBase,
  select: (m: MutationSpec) => boolean,
  own: string,
  catalog: readonly Drone[],
  short: readonly string[],
): KnownAnswerCase[] {
  const lang = textLanguage(b.text);
  if (lang === "other") return [];
  const label = (LABELS[b.semantic] ?? MORE_LABELS[b.semantic])?.[lang];
  const unit = UNIT_TEXT[b.unit]?.[lang];
  const value = constructedValue(b.text, b.value, b.expected);
  if (!label || !unit || value === undefined) return [];
  const lower = b.text.toLowerCase();
  const ownNames = catalogNames(b.drone).map((n) => n.toLowerCase());
  const invented = inventedFor(lang, catalog);
  const shorts = short.filter(
    (n) => !lower.includes(n.toLowerCase()) && !ownNames.some((o) => o.includes(n.toLowerCase())),
  );
  const out: KnownAnswerCase[] = [];
  for (const m of MUTATIONS) {
    if (!select(m) || !m.langs.includes(lang) || m.fits?.(b) === false) continue;
    const id = `${b.stem}:${m.name}`;
    const other =
      m.other === "invented" ? pick(invented, id) : m.other === "short" ? pick(shorts, id) : "";
    if (other === undefined) continue;
    const built = m.build({
      lang,
      own,
      other,
      label,
      value: String(value),
      unit,
      rawRight: b.raw,
      semantic: b.semantic,
    });
    const right = m.kind === "right";
    out.push({
      id,
      kind: m.kind,
      fixtureId: b.fixtureId,
      aimedAt: m.aimedAt,
      mutation: m.name,
      drone: b.drone,
      spec: attributeOf(b.semantic, b.unit),
      claim: right
        ? claimOf(id, b.fixtureId, b.value, b.raw, built.quote, built.anchor)
        : claimOf(id, b.fixtureId, value, `${value} ${unit}`, built.quote, built.anchor),
      text: `${b.text.trimEnd()}\n\n${built.block}`,
    });
  }
  return out;
}

/** The right-case variants and wrong cases a figure's post gives, for the path that passes it. */
function variantsOf(
  f: Figure,
  path: IdentityPath,
  own: string,
  catalog: readonly Drone[],
  short: readonly string[],
): KnownAnswerCase[] {
  return casesFromBase(baseOfFigure(f), (m) => m.from.includes(path), own, catalog, short);
}

/**
 * The wrong cases aimed at one path, built on a post (the path brake builds them on real posts).
 * Whether the post is one that path passes is for the caller to say: a real claim on that path is.
 */
export function wrongCasesFor(
  b: MutationBase,
  aimedAt: IdentityPath,
  own: string,
  catalog: readonly Drone[],
  short: readonly string[],
): KnownAnswerCase[] {
  return casesFromBase(b, (m) => m.kind === "wrong" && m.aimedAt === aimedAt, own, catalog, short);
}

// ---------------------------------------------------------------------------------------------
// Invariants
// ---------------------------------------------------------------------------------------------

function invariantsOf(
  f: Figure,
  right: KnownAnswerCase,
  catalog: readonly Drone[],
): KnownAnswerCase[] {
  const candidate: ControlCandidate = {
    drone: f.drone,
    spec: right.spec,
    claim: right.claim as SpecClaim & { id: string; sourceId: string },
    family: attributeFamily(f.semantic),
    language: textLanguage(f.fx.text),
  };
  const out: KnownAnswerCase[] = [];
  const sibling = wrongSystemFor(candidate, catalog, f.fx.text);
  if (sibling) {
    const id = `${stem(f)}:wrong_system`;
    out.push({
      ...right,
      id,
      kind: "invariant",
      mutation: "wrong_system",
      drone: sibling,
      claim: { ...right.claim, id },
    });
  }
  const altered = alteredControlValue(right.spec, right.claim, f.fx.text);
  const number = altered ? Number(/\d[\d,]*(?:\.\d+)?/.exec(altered)?.[0]?.replace(/,/g, "")) : NaN;
  if (altered && Number.isFinite(number)) {
    const id = `${stem(f)}:altered_figure`;
    out.push({
      ...right,
      id,
      kind: "invariant",
      mutation: "altered_figure",
      claim: { ...right.claim, id, value: number, raw: altered },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The whole set
// ---------------------------------------------------------------------------------------------

/**
 * Every case, sorted by id. `catalog` is the one array every case is verified against: the
 * verifier caches its scans per catalogue object, so a copy per case would be the slow part.
 */
export function buildKnownAnswerCases(
  fixtures: readonly EvalFixture[],
  catalog: readonly Drone[],
): KnownAnswerCase[] {
  const figures = figuresOf(fixtures, catalog);
  const short = shortNames(catalog);
  const cases: KnownAnswerCase[] = [];
  for (const f of figures) {
    const right = rightCase(f);
    cases.push(right);
    cases.push(...invariantsOf(f, right, catalog));
    // The path that passes the right case decides which mutations it can be a base for: a
    // variant of a post the path would not take proves nothing about that path.
    const diag = diagnoseIdentity(
      right.drone,
      right.claim,
      right.text,
      catalog,
      AT,
      attributeSemantic(right.spec),
    );
    if (diag.resolutionPath && diag.resolvedSystem)
      cases.push(...variantsOf(f, diag.resolutionPath, diag.resolvedSystem, catalog, short));
  }
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`known answer id ${c.id} is built twice`);
    ids.add(c.id);
  }
  return cases.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

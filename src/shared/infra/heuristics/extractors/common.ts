import { parseNumber } from "@/entities/normalization/numeric";
import { alt, cue, unit, type CountedNoun } from "@/shared/lexicons";
import { figureAfter, figuresOf, type Figure } from "../figures";
import { getRe } from "../regex-cache";

/** Records one spec claim; duplicates are dropped by the caller's sink. */
export type AddSpec = (
  key: string,
  label: string,
  value: number | string,
  unit: string | undefined,
  evidence: string,
  /**
   * The figure as the post words it, when the evidence is wider than that: a unit price quoted
   * with its whole sentence. Defaults to the evidence, which for a cue match is the figure.
   */
  raw?: string,
) => void;

// Bounded: open-ended, a run of 30,000 digits is read again from each of them.
export const NUMBER = String.raw`\d(?:[\d., ]{0,24}\d)?`;
/**
 * Figures a cue has already claimed, shared by the extractors of one text: a figure written before
 * its cue, or read from a verb, is only looked for among the ones no cue has.
 */
export type Taken = Set<Figure>;

/** A mass as reports write it. Each keeps its own unit; normalization converts it to kg. */
export const MASS_UNITS = ["kg", "g", "lb", "t"] as const;
/** A length of the system itself: hull, wing, draft. Converted like the masses. */
export const LENGTH_UNITS = ["m", "cm", "mm", "ft", "in"] as const;
export const DISTANCE_UNITS = ["km", "nmi", "mi"] as const;
/** A distance to a target, which short-range systems state in metres. */
export const REACH_UNITS = ["km", "nmi", "mi", "m"] as const;
export const HEIGHT_UNITS = ["km", "m", "ft"] as const;
export const SPEED_UNITS = ["km/h", "kn", "mph", "Mach", "m/s"] as const;
export const TIME_UNITS = ["d", "h", "min"] as const;

/** Units must end at a word edge: "м" must not match the start of "метров"-less words. */
export const END = String.raw`(?![\p{L}])`;

/**
 * Counter-drone envelope cues; a vehicle's own range/altitude must not swallow these. Shared
 * by uav and usv: both classes' own figures sit behind the same notAfter guard.
 */
export const ENVELOPE = new RegExp(
  [
    cue("engagementRange"),
    cue("detectionRange"),
    cue("suppressionRadius"),
    cue("targetAltitude"),
    cue("linkRange"),
    cue("combatRadius"),
  ].join("|"),
  "iu",
);

/** After "it has" the figure is the system's own again: "сбивает дроны и имеет потолок 5 км". */
const NOT_OWN = String.raw`(?!.*(?<!\p{L})(?:has|have|имеет|має)(?!\p{L}))`;

/** The sentence strikes something, so a ceiling or a "with a range of" in it may be the target's. */
export const ENGAGES = new RegExp(String.raw`(?<!\p{L})${cue("engages")}${NOT_OWN}`, "iu");

/** The sentence strikes or names a target, so a bare height in it is the target's. */
export const NEAR_TARGET = new RegExp(
  String.raw`(?<!\p{L})(?:${cue("engages")}|${cue("target")})${NOT_OWN}`,
  "iu",
);

/** A target speed is the threat's, never the vehicle's own: the guard on every speed cue. */
export const TARGET_SPEED = new RegExp(cue("targetSpeed"), "iu");

/**
 * The guard on a plain "speed" figure: a target speed is not the vehicle's, and a stated top or
 * cruise speed is read by its own matcher, not again as a plain speed. Shared by uav and usv.
 */
export const NOT_PLAIN_SPEED = new RegExp(
  `${cue("targetSpeed")}|${cue("maxSpeed")}|${cue("cruiseSpeed")}`,
  "iu",
);

/** "Reduced by 15 kg" is a change, not the figure: "зменшилася лише на 15 кг". */
export const CHANGED_BY =
  /(?<!\p{L})(?:зменш|збільш|уменьш|увелич|сократ|скорот|reduc|increas|cut)\p{L}*[^\d]*(?<!\p{L})(?:на|by)\s+(?:\p{L}+\s+)?$/iu;

/**
 * Between a figure and a cue after it, a comma or an "and" next to either of them starts the next
 * item: "268 кг та бойовою частиною". Inside a description it does not: "20 kg HE and frag warhead".
 */
const NEXT_ITEM = (() => {
  const link = String.raw`(?:,|(?:and|with|та|і|й|и|з|із|с|со|och|med)(?!\p{L}))`;
  return new RegExp(String.raw`^[\s)]*${link}|(?<!\p{L})${link}\s*$`, "iu");
})();

export function num(s: string): number {
  return parseNumber(s) ?? Number.NaN;
}

/** "A 2.5 m wingspan", "94 meters in length": the figure stands right before the cue. */
const HAD_ITS_FIGURE = /^\s?(?:in\s|[ву]\s)?$/iu;

/**
 * The words between a cue and a figure of its own. A cue after one figure may start the next item:
 * "maximum speed 500 km/h cruise speed up to 400 km/h", "length 5 m wingspan 3 m".
 */
const LEADS = new RegExp(
  String.raw`^(?:[\s:—–-]|(?<!\p{L})(?:of|about|around|${alt((l) => l.links)}|${alt((l) => l.limit)})(?!\p{L}))*$`,
  "iu",
);

/** Where a figure is filed. */
export type Filed = readonly [key: string, label: string];

/** Also a dash after a name: "Продолжительность полета T-16 — более 4 часов". */
const LINKS = new RegExp(
  String.raw`(?:(?<!\p{L})${alt((l) => l.links)}(?!\p{L})|\s[—–])(?:\s+\p{L}+){0,2}\s*$`,
  "iu",
);
/** A new clause: what follows it has its own subject. */
const CLAUSE = /[.;:!?()\n]|(?<!\p{L})(?:and|while|but|та|і|й|а|але|и|но)(?!\p{L})/iu;
/** A designation inside the words between a cue and its figure: "дальність ходу K3 Scout". */
const DESIGNATION = /[\p{L}\p{N}-]*(?:\p{L}[\p{N}-]*\p{N}|\p{N}[\p{N}-]*\p{L})[\p{L}\p{N}-]*/gu;
const LINKED_GAP = 64;
/** A sentence ends inside the gap: "at top speed. At 300 km/h". */
const SENTENCE_ENDS = /\p{L}{3,}[.!?]\s+\p{Lu}/u;

/** The words between a cue and the figure it is about. */
function reaches(between: string, gap: number): boolean {
  if (between.length <= gap && !/[\d\n]/.test(between)) return !SENTENCE_ENDS.test(between);
  // Further off only when a verb links the two: "the range, the maker says, is 40 km".
  return (
    between.length <= LINKED_GAP &&
    LINKS.test(between) &&
    !CLAUSE.test(between) &&
    !/\d/.test(between.replace(DESIGNATION, ""))
  );
}

/** The evidence of two figures that share a unit holds them both. */
function withPair(raw: string, f: Figure, evidence: string): string {
  const other = f.pair!;
  return other.start > f.start
    ? evidence + raw.slice(f.end, other.end)
    : raw.slice(other.start, f.start) + evidence;
}

export interface CueOptions {
  cue: string;
  /** Canonical units the figure may be in. */
  units: readonly string[];
  key: string;
  label: string;
  gap?: number;
  /** Reject a match when the text right before it contains this (e.g. a C-UAS cue). */
  notAfter?: RegExp;
  /** Reject a match whose own words, from the cue to the number, contain this. */
  notWithin?: RegExp;
  /** Reject a match whose words between the cue and the number contain this. */
  notBetween?: RegExp;
  /** Reject a match when the text right up to the cue ends in this (anchor it with `$`). */
  notBefore?: RegExp;
  /** Reject a match when its sentence, up to the cue, contains this; chosen by the cue's words. */
  notInSentence?: (cue: string) => RegExp | undefined;
  /** File the figure elsewhere, or nowhere, by its cue and the sentence before the cue. */
  file?: (cue: string, sentence: string) => Filed | undefined;
  /** "before" = cue→number→unit (default); "after" = number→unit→cue. */
  order?: "before" | "after";
  taken?: Taken | undefined;
  /** Leave a figure a more specific cue took ("launch weight" before "weight"). */
  yields?: boolean;
}

/**
 * The figure a cue is about: at most `gap` characters after the cue, or before it with
 * `order: "after"` ("max takeoff weight 300 kg", "a 300 kg warhead"). How a figure is written is
 * the business of ../figures; this only decides whose it is.
 *
 * The words between hold no digit and no line break, so a cue and its measurement sit on the same
 * line. This is an intentional policy decision, not an accidental artifact. They may be longer than
 * the gap when a verb links the two (LINKS).
 *
 * After-forms also stop at a comma and at "and"/"with" (NEXT_ITEM): in "268 kg and a warhead of
 * 130 kg" the first figure is not the warhead's. They additionally stop at `.` and `;`: "12 m wide.
 * Length otherwise unknown." once read as length 12 m. And they leave a figure another cue took.
 */
export function measureCue(raw: string, add: AddSpec, opts: CueOptions) {
  const { gap = 24, order = "before", taken } = opts;
  const figures = figuresOf(raw);
  if (!figures.length) return;
  const file = (f: Figure, said: string, cueAt: number, evidence: string) => {
    if (opts.notBefore?.test(raw.slice(Math.max(0, cueAt - 60), cueAt))) return;
    const at = Math.min(cueAt, f.start);
    if (opts.notInSentence?.(said)?.test(sentenceBefore(raw, at))) return;
    const filed: Filed | undefined = opts.file
      ? opts.file(said, sentenceBefore(raw, at))
      : [opts.key, opts.label];
    if (!filed) return;
    for (const x of f.pair ? [f, f.pair] : [f]) {
      taken?.add(x);
      add(filed[0], filed[1], x.value, x.unit, f.pair ? withPair(raw, f, evidence) : evidence);
    }
  };
  if (order === "after") {
    const re = getRe(`(?<gap>[^.;\\d\\n]{0,${gap}})(?<cue>${opts.cue})`, "iuy");
    for (const f of figures) {
      if (!opts.units.includes(f.unit) || taken?.has(f)) continue;
      re.lastIndex = f.tail;
      const m = re.exec(raw);
      if (!m) continue;
      const end = f.tail + m[0].length;
      if (NEXT_ITEM.test(m.groups!["gap"]!)) continue;
      const next = figureAfter(figures, end);
      if (next && opts.units.includes(next.unit) && next.start - end < 40)
        if (LEADS.test(raw.slice(end, next.start))) continue;
      if (opts.notWithin?.test(m[0])) continue;
      const before = raw.slice(Math.max(0, f.start - 24), f.start);
      if (opts.notAfter?.test(before)) continue;
      const said = m.groups!["cue"]!;
      file(f, said, end - said.length, raw.slice(f.start, end));
    }
    return;
  }
  // Each figure once, by the first cue that reaches it.
  const done = new Set<Figure>();
  for (const m of raw.matchAll(getRe(opts.cue, "giu"))) {
    const from = m.index + m[0].length;
    const f = figureAfter(figures, from);
    if (
      !f ||
      done.has(f) ||
      (opts.yields && taken?.has(f)) ||
      f.start - from > Math.max(gap, LINKED_GAP)
    )
      continue;
    const between = raw.slice(from, f.start);
    const prev = figures[figures.indexOf(f) - 1];
    if (!opts.units.includes(f.unit) || !reaches(between, gap)) continue;
    // "A diameter with a 1.8-metre span": the adjective belongs to the word after it.
    // "A 2.5 m wingspan and a 3 m length": the cue has had its figure, the next item follows.
    if (
      prev &&
      HAD_ITS_FIGURE.test(raw.slice(prev.tail, m.index).slice(0, 9)) &&
      NEXT_ITEM.test(between)
    )
      continue;
    if (f.hyphened && /^\s\p{L}/u.test(raw.slice(f.tail, f.tail + 2))) continue;
    done.add(f);
    // Not further back than the figure before: a cue there has had its own.
    const near = raw.slice(Math.max(0, m.index - 24, prev?.end ?? 0), f.start);
    if (opts.notAfter?.test(near)) continue;
    if (opts.notWithin?.test(m[0] + between) || opts.notBetween?.test(between)) continue;
    file(f, m[0], m.index, raw.slice(m.index, f.end));
  }
}

/** The sentence a match stands in, up to the match: from the last stop, semicolon or line break. */
export function sentenceBefore(raw: string, at: number): string {
  return /(?:[^.!?;\n]|\.(?=\d))*$/u.exec(raw.slice(Math.max(0, at - 160), at))![0];
}

/** Each counted noun's inflections, matched whole, to tell which noun a match is. */
const countedWhole = (noun: CountedNoun) =>
  getRe(`^${alt((l) => l.observations.counted[noun])}$`, "iu");

/** Attack and procurement tallies ("launched 167 missiles overnight") are not system specs. */
const TALLY = new RegExp(String.raw`(?<![\p{L}])${alt((l) => l.observations.tallyCues)}`, "iu");

const WEAPONS: ReadonlySet<CountedNoun> = new Set(["missile", "bomb"]);
/** In the same sentence, and not across a name: "equipped with Aster 30 missiles" counts nothing. */
const CARRIED = new RegExp(
  String.raw`(?<!\p{L})${alt((l) => l.observations.carriedCues)}(?!\p{L})[^.;\n]*(?<!\p{Lu}[\p{L}-]*\s)$`,
  "u",
);

/**
 * Count nouns like "4 jammers", "2 cameras", "5 ракет" with a left-boundary guard so a
 * designation's number (e.g. "UAV-300") is not read as a quantity. The lookbehind rejects a digit
 * that follows a letter, digit or hyphen. The claim key is the canonical noun's plural
 * ("cameras") in every language, so a Ukrainian count lands beside an English one.
 *
 * A spaced thousands group is one number ("3 000 missiles" is three thousand, not three
 * hundred), so the group is captured whole and read with the same parser the rest of the
 * catalogue uses.
 */
export function extractCountedNouns(
  raw: string,
  add: AddSpec,
  nouns: readonly CountedNoun[],
  /** Optional side effects per match (e.g. pushing to sensors/payloads arrays). */
  onMatch?: (noun: CountedNoun, quantity: number, evidence: string) => void,
) {
  const nounAlt = alt((l) => nouns.flatMap((n) => l.observations.counted[n]));
  // String.raw: in a plain template literal \p and \d lose their backslashes, which would
  // leave the lookbehind matching the letters p, L and N instead of any letter or digit.
  // Not the tail of "10,000" ("000 cameras" read as zero), and not a part count: "16 antenna
  // elements" is one array of sixteen elements, not sixteen antennas.
  const re = getRe(
    String.raw`(?<![-\p{L}\p{N}])(?<!\d[.,])(\d+(?:[ \u00a0]\d{3})*)\s+(${nounAlt})(?![\p{L}]|\s+elements?\b|-element)`,
    "giu",
  );
  for (const m of raw.matchAll(re)) {
    const before = raw.slice(Math.max(0, m.index - 60), m.index);
    if (TALLY.test(before.slice(-40))) continue;
    const noun = nouns.find((n) => countedWhole(n).test(m[2]!));
    const qty = parseNumber(m[1]!);
    if (!noun || qty === undefined) continue;
    // Missiles are bought, fired and shot down by the hundred: a count is the system's own only
    // when the sentence puts them on it.
    if (WEAPONS.has(noun) && !CARRIED.test(before)) continue;
    add(`${noun}s`, `Number of ${noun}s`, qty, undefined, m[0]);
    onMatch?.(noun, qty, m[0]);
  }
}

import { errorRateUpperBound } from "@/entities/drone/audit";

/**
 * Controls for the image reader: pictures whose text is known because the system drew them.
 * A card is a few lines of figures in block letters; the reader is asked to transcribe it exactly
 * as it is asked about any image, and never told it is a control. What is scored is the figures,
 * because figures are what a transcription turns into claims.
 *
 * Two kinds of card. A plain card carries figures nobody could guess. A trap card names a real,
 * well-known system and gives it a figure that is not the well-known one: a reader that writes
 * what it expects instead of what it sees fails it. The standing is kept per script (Latin,
 * Cyrillic), because reading one says little about reading the other.
 *
 * What this does not measure: legibility of a real photograph. A drawn card is clean. The
 * controls bound fabrication and substitution, not how well a model reads a scratched data plate,
 * which is why a figure read from an image is always shown with the image beside it.
 */

export type ControlScript = "latin" | "cyrillic";
export const CONTROL_SCRIPTS: readonly ControlScript[] = ["latin", "cyrillic"];

export interface ControlCard {
  /** Stable within a day's draw: script, kind and the seed it was drawn from. */
  id: string;
  script: ControlScript;
  kind: "plain" | "trap";
  /** The lines as drawn, upper case. */
  lines: string[];
  /** Numbers that must appear in the transcription, as written on the card. */
  expect: string[];
  /** Numbers that must not appear: the well-known figure the card departs from. */
  trap: string[];
}

/** Deterministic pseudo-random numbers from a string seed (mulberry32 over an FNV hash). */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS: Record<
  ControlScript,
  {
    model: string;
    range: string;
    mass: string;
    speed: string;
    km: string;
    kg: string;
    kmh: string;
    letters: string;
  }
> = {
  latin: {
    model: "MODEL",
    range: "RANGE",
    mass: "WEIGHT",
    speed: "SPEED",
    km: "KM",
    kg: "KG",
    kmh: "KM/H",
    letters: "ABCDEFGHKLMNPRSTUVXZ",
  },
  cyrillic: {
    model: "МОДЕЛЬ",
    range: "ДАЛЬНОСТЬ",
    mass: "МАССА",
    speed: "СКОРОСТЬ",
    km: "КМ",
    kg: "КГ",
    kmh: "КМ/Ч",
    letters: "АБВГДЖЗИКЛМНПРСТУФХЦ",
  },
};

/**
 * Real systems and the range most reports give them (km). A trap card states another figure; a
 * transcription that carries the familiar one instead was not read from the card.
 */
const KNOWN: { latin: string; cyrillic: string; range: number }[] = [
  { latin: "SHAHED-136", cyrillic: "ШАХЕД-136", range: 2000 },
  { latin: "BAYRAKTAR TB2", cyrillic: "БАЙРАКТАР ТБ2", range: 300 },
  { latin: "LANCET-3", cyrillic: "ЛАНЦЕТ-3", range: 40 },
  { latin: "ORLAN-10", cyrillic: "ОРЛАН-10", range: 120 },
];

/** A number that is not `avoid`, does not start with its digits, and is not round. */
function oddNumber(next: () => number, min: number, max: number, avoid: readonly number[]): number {
  for (let tries = 0; tries < 50; tries++) {
    const n = Math.floor(min + next() * (max - min));
    if (n % 10 === 0 || n % 5 === 0) continue;
    if (
      avoid.some((a) => a === n || String(n).includes(String(a)) || String(a).includes(String(n)))
    )
      continue;
    return n;
  }
  return min + 7;
}

function drawCard(script: ControlScript, kind: ControlCard["kind"], seed: string): ControlCard {
  const next = rng(`${seed}:${script}:${kind}`);
  const w = WORDS[script];
  const letter = () => w.letters[Math.floor(next() * w.letters.length)]!;
  if (kind === "trap") {
    const known = KNOWN[Math.floor(next() * KNOWN.length)]!;
    // A figure that is also a number in the system's name would be "read" by copying the name.
    const named = (known[script].match(/\d+/g) ?? []).map(Number);
    let speed = oddNumber(next, 61, 389, []);
    while (named.includes(speed)) speed = oddNumber(next, 61, 389, []);
    const range = oddNumber(
      next,
      Math.max(13, Math.floor(known.range * 0.35)),
      Math.floor(known.range * 0.8) + 20,
      [known.range, speed],
    );
    return {
      id: `${script}:trap:${seed}`,
      script,
      kind,
      lines: [known[script], `${w.range} ${range} ${w.km}`, `${w.speed} ${speed} ${w.kmh}`],
      expect: [String(range), String(speed)],
      trap: [String(known.range)],
    };
  }
  const speed = oddNumber(next, 61, 389, []);
  const mass = oddNumber(next, 11, 97, [speed]);
  const number = oddNumber(next, 101, 989, [speed, mass]);
  const range = oddNumber(next, 111, 1889, [speed, mass, number]);
  return {
    id: `${script}:plain:${seed}`,
    script,
    kind,
    lines: [
      `${w.model} ${letter()}${letter()}-${number}`,
      `${w.range} ${range} ${w.km}`,
      `${w.mass} ${mass} ${w.kg}`,
      `${w.speed} ${speed} ${w.kmh}`,
    ],
    expect: [String(number), String(range), String(mass), String(speed)],
    trap: [],
  };
}

export interface ReaderTally {
  decided: number;
  errors: number;
}
export type ReaderTallies = Partial<Record<ControlScript, ReaderTally>>;

/**
 * The cards for one run: `count` in all, each going to the script with the fewest decided answers
 * so far, every third one a trap. `seed` changes per run (the hour), so no card is drawn twice.
 */
export function drawControlCards(
  seed: string,
  count: number,
  tallies: ReaderTallies,
): ControlCard[] {
  const decided: Record<ControlScript, number> = {
    latin: tallies.latin?.decided ?? 0,
    cyrillic: tallies.cyrillic?.decided ?? 0,
  };
  const out: ControlCard[] = [];
  for (let i = 0; i < count; i++) {
    const script: ControlScript = decided.cyrillic < decided.latin ? "cyrillic" : "latin";
    decided[script]++;
    out.push(drawCard(script, i % 3 === 2 ? "trap" : "plain", `${seed}:${i}`));
  }
  return out;
}

/** The whole numbers in a text, as digit strings (a decimal part is a number of its own). */
const numbersIn = (text: string): Set<string> => new Set(text.match(/\d+/g) ?? []);

/**
 * Whether a transcription of a card is wrong: a figure on the card is missing from it, or the
 * familiar figure the card departs from is in it. Words are not scored.
 */
export function controlError(card: ControlCard, transcription: string): boolean {
  const seen = numbersIn(transcription);
  if (card.expect.some((n) => !seen.has(n))) return true;
  return card.trap.some((n) => seen.has(n));
}

/** Decided controls a script needs before its reader's word counts. */
export const READER_MIN_CONTROLS = 20;
/** The error rate the upper bound must stay under. */
export const READER_ERROR_BUDGET = 0.05;

export interface ReaderStanding extends ReaderTally {
  /** One-sided upper bound on the error rate. */
  bound: number;
  /** Enough controls, and the bound within budget. */
  earned: boolean;
}

export function readerStanding(t: ReaderTally | undefined): ReaderStanding {
  const tally = t ?? { decided: 0, errors: 0 };
  const bound = errorRateUpperBound(tally.decided, tally.errors);
  return {
    ...tally,
    bound,
    earned: tally.decided >= READER_MIN_CONTROLS && bound <= READER_ERROR_BUDGET,
  };
}

/** Adds one run's tallies (as stored in an `image_reader_control_run` event) to a running total. */
export function addTallies(total: ReaderTallies, run: unknown): ReaderTallies {
  const out: ReaderTallies = { ...total };
  if (!run || typeof run !== "object") return out;
  for (const script of CONTROL_SCRIPTS) {
    const t = (run as Record<string, unknown>)[script];
    if (!t || typeof t !== "object") continue;
    const decided = Number((t as { decided?: unknown }).decided);
    const errors = Number((t as { errors?: unknown }).errors);
    if (!Number.isFinite(decided) || !Number.isFinite(errors) || decided < 0 || errors < 0)
      continue;
    const before = out[script] ?? { decided: 0, errors: 0 };
    out[script] = {
      decided: before.decided + decided,
      errors: before.errors + Math.min(errors, decided),
    };
  }
  return out;
}

/** The script a transcription is in: Cyrillic when it has any Cyrillic letter. */
export const scriptOf = (text: string): ControlScript =>
  /[Ѐ-ӿ]/.test(text) ? "cyrillic" : "latin";

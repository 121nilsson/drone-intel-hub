import type {
  PayloadObservation,
  SensorObservation,
  SupplyComponent,
} from "@/entities/drone/types";
import { ENGINE_RULE_PART } from "@/entities/drone/component-key";
import { NAME_STOPWORDS } from "@/entities/drone/catalog-names";
import { statedFrequencies } from "@/entities/normalization/frequency-text";
import { alt, type CountedNoun, type GuidanceMode } from "@/shared/lexicons";
import { extractCountedNouns, type AddSpec } from "./common";

/** Non-spec observations an extractor can record alongside spec claims. */
export interface ObservationSink {
  payloads: PayloadObservation[];
  sensors: SensorObservation[];
  components: SupplyComponent[];
  guidance: string[];
}

/** A lexicon fragment as a whole word: no letter or digit may touch it on either side. */
const word = (frag: string) => `(?<![\\p{L}\\p{N}])${frag}(?![\\p{L}\\p{N}])`;

const COUNTED: CountedNoun[] = ["jammer", "camera", "missile", "rotor", "antenna", "bomb"];

/**
 * Counted equipment ("4 jammers", "2 cameras", "5 ракет"). The left-boundary guard in
 * extractCountedNouns keeps a designation's number ("UAV-300 MISSILE") from becoming a count.
 */
export function extractCountedEquipment(raw: string, add: AddSpec, sink: ObservationSink) {
  extractCountedNouns(raw, add, COUNTED, (noun, quantity, evidence) => {
    if (noun === "camera")
      sink.sensors.push({
        name: evidence,
        category: "camera",
        quantity,
        evidence,
        confidence: 0.8,
      });
    if (noun === "bomb" || noun === "missile")
      sink.payloads.push({ name: noun, category: noun, quantity, evidence, confidence: 0.8 });
  });
}

const sensorWords = (pick: "thermal" | "eo" | "camera") => alt((l) => l.observations.sensors[pick]);
const THERMAL = new RegExp(`^${sensorWords("thermal")}$`, "iu");
/** A model is one token, optionally with a 2-4 digit number ("Wiris 640"); same line only. */
const MODEL = String.raw`[\p{L}\p{N}][\p{L}\p{N}-]*(?:[^\S\n]+\d{2,4})?`;
/**
 * "Wiris 640 thermal camera" (model first, English and Swedish) or "тепловізійна камера Boson
 * 640" (model last, Ukrainian and Russian). The kind starts a word ("their camera" holds no "ir
 * camera", "video camera" no "eo") and may touch the noun: "värmekamera".
 */
const SENSOR = new RegExp(
  String.raw`(?:(${MODEL})[^\S\n]+)?((?<![\p{L}\p{N}])(${alt((l) => [...l.observations.sensors.thermal, ...l.observations.sensors.eo])})[\s-]*${sensorWords("camera")})(?![\p{L}])(?:[^\S\n]+(${MODEL}))?`,
  "giu",
);

/**
 * A model name has a capital letter or a digit and is not a common word. The pattern is
 * case-insensitive for the kind and the noun, so without this "a thermal camera" stored the
 * model "a" and "the EO camera" the model "the".
 */
function modelName(s: string | undefined): string | undefined {
  if (!s) return undefined;
  if (!/^\p{Lu}/u.test(s) && !/\d/.test(s)) return undefined;
  if (NAME_STOPWORDS.has(s.toLowerCase()) || THERMAL.test(s)) return undefined;
  return s;
}

/** Named and unnamed EO / thermal cameras ("a Wiris 640 thermal camera"). */
export function extractSensors(raw: string, sink: ObservationSink) {
  for (const m of raw.matchAll(SENSOR)) {
    const phrase = m[2]!;
    // Both sides may offer a name; one with a digit is the model ("Встановлено тепловізійну
    // камеру Boson 640": the capitalised verb is not), otherwise the English order wins.
    const b = modelName(m[1]);
    const a = modelName(m[4]);
    const useAfter = a !== undefined && (b === undefined || (/\d/.test(a) && !/\d/.test(b)));
    const before = useAfter ? undefined : b;
    const after = useAfter ? a : undefined;
    const phraseAt = m[0].indexOf(phrase, m[1] ? m[1].length : 0);
    const start = before ? 0 : phraseAt;
    const end = after ? m[0].length : phraseAt + phrase.length;
    const evidence = m[0].slice(start, end);
    const model = before ?? after;
    sink.sensors.push({
      name: evidence.replace(/\s+/g, " ").trim(),
      ...(model ? { model } : {}),
      category: THERMAL.test(m[3]!) ? "thermal" : "eo",
      evidence,
      confidence: 0.85,
    });
  }
}

const GUIDANCE_MODES: GuidanceMode[] = [
  "GPS",
  "GNSS",
  "INS",
  "inertial",
  "terrain matching",
  "visual navigation",
  "fiber optic",
];
const MODE_RE = GUIDANCE_MODES.map((mode) => ({
  mode,
  re: new RegExp(word(alt((l) => l.observations.guidance[mode])), "giu"),
}));
const SATELLITE_ABSENT = new RegExp(word(alt((l) => l.observations.gpsAbsent)), "iu");
const SATELLITE_THREAT = new RegExp(`^[\\s-]*${alt((l) => l.observations.gpsThreat)}`, "iu");

/** A sentence ends at . ! ? ; followed by a space or the end, or at a line break; not "2.5". */
const SENTENCE_END = /[.!?;](?=\s|$)|\n/g;

/** The sentence(s) holding raw[from, to): their start and end offsets, punctuation included. */
function sentenceAround(raw: string, from: number, to: number): [number, number] {
  let start = 0;
  for (const m of raw.matchAll(SENTENCE_END)) {
    if (m.index < from) start = m.index + 1;
    else if (m.index >= to) return [start, m.index + (m[0] === "\n" ? 0 : 1)];
  }
  return [start, raw.length];
}

/**
 * "without GPS", "GPS jamming", "GPS-denied": this mention describes a threat or an absence,
 * not a guidance mode. Judged per mention, so one sentence about jamming does not cancel the
 * GPS guidance another sentence states.
 */
function satelliteDenied(raw: string, at: number, end: number): boolean {
  // The window stops at a sentence end inside it. Searched in the window only: scanning from the
  // start of the post for each mention was quadratic on a post of many short GPS sentences.
  const lead = raw.slice(Math.max(0, at - 24), at);
  let cut = 0;
  for (const m of lead.matchAll(SENTENCE_END)) cut = m.index + 1;
  return SATELLITE_ABSENT.test(lead.slice(cut)) || SATELLITE_THREAT.test(raw.slice(end, end + 16));
}

/**
 * Guidance / navigation modes; recorded both as an observation and one combined spec. The spec's
 * evidence is the sentence span that names the modes, verbatim, because the evidence brake drops
 * a figure whose quote is not in the post: the joined list ("GPS, INS") never was.
 */
export function extractGuidance(raw: string, add: AddSpec, sink: ObservationSink) {
  const hits: Array<{ mode: GuidanceMode; at: number; end: number }> = [];
  for (const { mode, re } of MODE_RE)
    for (const m of raw.matchAll(re)) {
      const at = m.index;
      const end = at + m[0].length;
      if ((mode === "GPS" || mode === "GNSS") && satelliteDenied(raw, at, end)) continue;
      hits.push({ mode, at, end });
    }
  if (!hits.length) return;
  const modesIn = (from: number, to: number) =>
    GUIDANCE_MODES.filter((mode) =>
      hits.some((h) => h.mode === mode && h.at >= from && h.end <= to),
    );
  sink.guidance.push(...modesIn(0, raw.length));
  const first = hits.reduce((a, b) => (b.at < a.at ? b : a));
  const last = hits.reduce((a, b) => (b.end > a.end ? b : a));
  let [start, end] = sentenceAround(raw, first.at, last.end);
  // Modes spread over a long post: the first sentence and the modes it names stand alone.
  if (end - start > 300) [start, end] = sentenceAround(raw, first.at, first.end);
  const modes = modesIn(start, end);
  add(
    "guidance",
    "Guidance / navigation",
    modes.join(", "),
    undefined,
    raw.slice(start, end).trim(),
  );
}

/** "powered by a Mado MD-550", "двигуном Mado MD-550". The model is case-sensitive: a name. */
const PROPULSION = new RegExp(
  String.raw`(?<![\p{L}])${alt((l) => l.observations.propulsion)}[:\s]+(?:(?:a|an|the)\s+)?([A-Z][A-Za-z0-9.-]+(?:\s+[A-Z0-9][A-Za-z0-9.-]+){0,2})`,
  "gu",
);

/** Named engines / motors. */
export function extractPropulsion(raw: string, sink: ObservationSink) {
  for (const m of raw.matchAll(PROPULSION)) {
    sink.components.push({
      part: ENGINE_RULE_PART,
      manufacturer: "Unknown",
      origin: "??",
      model: m[1]!.trim(),
      category: "propulsion",
      evidence: m[0],
      confidence: 0.7,
    });
  }
}

/**
 * Frequency references ("900 MHz", "5 MHz-6 GHz", "2870–4500 МГц") plus a CRPA antenna mention, as raw
 * band labels, each once; link-role splitting (control / video / GNSS / radar) stays in
 * normalization, and so does what counts as one figure (`statedFrequencies`). Shared by the
 * whole-text scan and the per-system clause contexts so the rule lives in exactly one place.
 */
export function extractRfBands(raw: string): string[] {
  const bands = statedFrequencies(raw).map((f) => f.label);
  if (/crpa|kometa/i.test(raw)) bands.push("CRPA");
  return [...new Set(bands)];
}

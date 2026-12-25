import { foldName, kindOf, type KindEntry } from "./kind-lexicon";
import { readingsOf, reportsOf } from "./observation-sources";
import type { SensorObservation } from "./types";

/**
 * What kind of sensor a report names, from its words in English, Ukrainian and Russian. Reports
 * write one sensor many ways ("камера", "cameras", "thermal imaging sensor"), so the dossier
 * groups them by this kind. It is derived for display and never stored: the observation keeps
 * what the report said, and only `sensorCategoryFor` may fill the stored category.
 */
export type SensorKind =
  | "camera"
  | "thermal"
  | "radar"
  | "lidar"
  | "laser"
  | "magnetometer"
  | "compass"
  | "inertial"
  | "altimeter"
  | "gnss"
  | "acoustic"
  | "electronic-support"
  | "proximity"
  /** The report says "sensors" and nothing about what they sense. */
  | "unstated"
  /** The name carries no kind a lexicon can read (a product name, say). */
  | "other";

export const SENSOR_KIND_LABEL: Record<SensorKind, string> = {
  camera: "Camera / electro-optical",
  thermal: "Thermal / infrared",
  radar: "Radar",
  lidar: "Lidar",
  laser: "Laser rangefinder / designator",
  magnetometer: "Magnetometer",
  compass: "Compass",
  inertial: "Inertial",
  altimeter: "Altimeter / barometer",
  gnss: "Satellite navigation",
  acoustic: "Acoustic / sonar",
  "electronic-support": "Radio-frequency / electronic support",
  proximity: "Proximity / fuze",
  unstated: "Sensor, kind not stated",
  other: "Other",
};

/** Most specific first: a thermal camera is thermal, a radar seeker is radar. */
const SENSOR_LEXICON: readonly KindEntry<SensorKind>[] = [
  { kind: "lidar", words: ["lidar", "microlidar", "лідар", "лидар"] },
  {
    kind: "radar",
    words: ["radar", "радар", "радіолок", "радиолок", "aesa", "synthetic aperture", "=sar"],
  },
  {
    kind: "thermal",
    words: [
      "thermal",
      "тепловіз",
      "тепловиз",
      "тепловізій",
      "infrared",
      "інфрачерв",
      "инфракрас",
      "flir",
      "=ir",
      "=mwir",
      "=lwir",
      "=swir",
      "=nir",
      "=ик",
      "=ік",
    ],
  },
  {
    kind: "acoustic",
    words: [
      "acoustic",
      "sonar",
      "microphone",
      "hydrophone",
      "sonobuoy",
      "акуст",
      "гідроакуст",
      "гидроакуст",
      "мікрофон",
      "микрофон",
      "гідролокатор",
      "гидролокатор",
      "=dvl",
      "doppler velocity",
    ],
  },
  { kind: "magnetometer", words: ["magnetomet", "магнітомет", "магнитомет"] },
  { kind: "compass", words: ["compass", "компас"] },
  {
    kind: "inertial",
    words: [
      "inertial",
      "=imu",
      "=ins",
      "gyro",
      "accelerometer",
      "інерц",
      "инерц",
      "гіроскоп",
      "гироскоп",
    ],
  },
  {
    kind: "altimeter",
    words: ["altimet", "barometer", "altitude sensor", "висотомір", "высотомер", "барометр"],
  },
  {
    kind: "gnss",
    words: ["=gps", "gnss", "glonass", "satellite navigation", "супутников", "спутников"],
  },
  { kind: "proximity", words: ["proximity", "fuze", "fuse"] },
  {
    kind: "electronic-support",
    words: [
      "electronic support",
      "electronic intelligence",
      "=esm",
      "=elint",
      "drone detect",
      "drone detector",
      "=rf",
      "rf sensing",
      "direction finding",
      "spectrum analy",
      "signals intelligence",
      "communications intelligence",
      "=sigint",
      "=comint",
      "radio signal",
      "радіосигнал",
      "радиосигнал",
      "радіочастот",
      "радиочастот",
      "радіоефір",
      "emission",
      "radio electronic",
      "=ais",
      "automatic identification",
      "threat detection",
      "radio frequency",
    ],
  },
  {
    kind: "camera",
    words: [
      "camera",
      "камер",
      "телекамер",
      "video",
      "відео",
      "видео",
      "imager",
      "imaging",
      "electro optic",
      "=eo",
      "=e o",
      "optic",
      "оптик",
      "оптич",
      "оптико",
      "optronic",
      "zoom",
      "gimbal",
      "vision",
      "visual",
      "зору",
      "зрени",
      "=hd",
      "livecam",
      "optoelectron",
      "електрооптич",
      "электрооптич",
      "day channel",
      "day and night",
      "дневного и ночного",
      "денного і нічного",
      "sight",
    ],
  },
  {
    kind: "laser",
    words: [
      "rangefinder",
      "range finder",
      "laser",
      "лазер",
      "designator",
      "далекомір",
      "дальномер",
    ],
  },
];

/** Names that say "a sensor" and nothing else. */
const GENERIC_SENSOR_WORDS = [
  "sensor",
  "датчик",
  "сенсор",
  "isr",
  "surveillance",
  "reconnaissance",
  "detection",
  "tracking",
  "seeker",
  "sensing",
  "самонаведен",
  "=гсн",
];

const FROM_STORED: Record<string, SensorKind> = {
  camera: "camera",
  eo: "camera",
  ir: "thermal",
  thermal: "thermal",
  radar: "radar",
  lidar: "lidar",
};

export function sensorKind(s: Pick<SensorObservation, "name"> & { category?: string }): SensorKind {
  const named = kindOf(s.name, SENSOR_LEXICON);
  if (named) return named;
  // A product name ("Giraffe 1X") says nothing, but the category the extractor gave it may.
  const stored = FROM_STORED[(s.category ?? "").trim().toLowerCase()];
  if (stored) return stored;
  const text = foldName(s.name);
  return GENERIC_SENSOR_WORDS.some((w) => text.includes(` ${w}`)) ? "unstated" : "other";
}

const STORED_THERMAL: readonly KindEntry<"ir" | "thermal">[] = [
  { kind: "thermal", words: ["thermal", "тепловіз", "тепловиз", "тепловізій", "flir"] },
  {
    kind: "ir",
    words: ["infrared", "інфрачерв", "инфракрас", "=ir", "=mwir", "=lwir", "=swir", "=nir"],
  },
];
const STORED_CAMERA: readonly KindEntry<"eo" | "camera">[] = [
  { kind: "eo", words: ["electro optic", "=eo", "=e o", "optronic", "оптико", "optics"] },
  { kind: "camera", words: ["camera", "камер", "телекамер"] },
];

const IN_UNION = new Set<string>(["camera", "eo", "ir", "thermal", "radar", "lidar", "other"]);

/**
 * The stored category the name gives, only for a value the stored union already holds, so a
 * sensor stored as "other" (the extractor's fall-back) or with no category is filed under what
 * its own name says. Kinds the union has no value for (magnetometer, compass...) give nothing.
 */
export function sensorCategoryFor(s: {
  name: string;
  category?: string;
}): SensorObservation["category"] | undefined {
  const kind = kindOf(s.name, SENSOR_LEXICON);
  let found: string | undefined;
  if (kind === "radar" || kind === "lidar") found = kind;
  else if (kind === "thermal") found = kindOf(s.name, STORED_THERMAL);
  else if (kind === "camera") found = kindOf(s.name, STORED_CAMERA) ?? "camera";
  return found && found !== "other" && IN_UNION.has(found)
    ? (found as SensorObservation["category"])
    : undefined;
}

export interface SensorGroup {
  kind: SensorKind;
  label: string;
  /** Reports that mention this kind: one per post, or per distinct quote when a post is unknown. */
  reports: number;
  observations: SensorObservation[];
}

const reportKey = (s: SensorObservation, i: number) =>
  s.sourceId ? `s:${s.sourceId}` : s.evidence ? `e:${s.evidence}` : `i:${i}`;

/** The sensors of one entry, one group per kind, the most reported first; nothing is merged in storage. */
export function groupSensors(sensors: readonly SensorObservation[]): SensorGroup[] {
  const by = new Map<SensorKind, { obs: SensorObservation[]; reports: Set<string> }>();
  sensors.forEach((s, i) => {
    const kind = sensorKind(s);
    const g = by.get(kind) ?? { obs: [], reports: new Set<string>() };
    g.obs.push(s);
    for (const r of reportsOf(readingsOf(s))) g.reports.add(reportKey(r, i));
    by.set(kind, g);
  });
  return [...by.entries()]
    .map(([kind, g]) => ({
      kind,
      label: SENSOR_KIND_LABEL[kind],
      reports: g.reports.size,
      observations: g.obs,
    }))
    .sort((a, b) => {
      // The two kinds that say least come last, whatever their count.
      const rank = (k: SensorKind) => (k === "other" ? 2 : k === "unstated" ? 1 : 0);
      return rank(a.kind) - rank(b.kind) || b.reports - a.reports;
    });
}

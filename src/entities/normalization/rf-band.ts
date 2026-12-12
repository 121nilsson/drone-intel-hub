import { isFiberOptic } from "./rf";

/**
 * The stored `RFLink.band` is free text from a model: "2.4_GHz", "2.4 GHz" and "2.4 ghz" are one
 * band, and "CRPA" or "LTE" are not bands at all. These two functions let a list fold the first
 * and set the second apart. Pure; the readable label is `rfBandLabel` in shared/ui/format.ts.
 */

/**
 * Two spellings of a band share a key when they differ only in case, spacing, underscores or
 * hyphens ("C band", "C-band"). A dot between digits is kept: "2.4 GHz" is not "24 GHz".
 */
export function rfBandKey(raw: string): string {
  return raw.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, "");
}

/**
 * What the text names. "band" is anything that reads as a frequency or a named band, which is
 * also what it falls back to; the others are not a band of the spectrum:
 * - antenna: a controlled-reception antenna (CRPA, Kometa)
 * - network: a cellular or satellite service (3G, LTE, Starlink, Iridium)
 * - fiber: a tether with no radio link
 */
export type RfBandKind = "band" | "antenna" | "network" | "fiber";

const ANTENNA = /\bcrpa\b|\bkometa\b|\bantenna\b/i;
const NETWORK =
  /^(?:[2-5]g|lte|gsm|umts|cdma|wi-?fi|starlink|iridium|inmarsat|satcom|cellular|mobile network)(?![\p{L}\p{N}])/iu;

export function rfBandKind(raw: string): RfBandKind {
  const t = raw.trim();
  if (isFiberOptic(t)) return "fiber";
  if (ANTENNA.test(t)) return "antenna";
  // "LTE/3G" and "3G" are networks; "Jammer 2.4 GHz" and "5G NR n78 3.5 GHz" carry a frequency.
  if (NETWORK.test(t) && !/\d\s*(?:khz|mhz|ghz)/i.test(t)) return "network";
  return "band";
}

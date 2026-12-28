import { grouped } from "@/shared/ui/format";

/** How many sources stand behind a figure, in words. */
export const sourcesText = (n: number): string => `${n} source${n === 1 ? "" : "s"}`;

const PLAIN =
  /^([~≥≤<>]?\s?\d[\d.,]*\+?(?:[–-]\d[\d.,]*\+?)?)\s?(\p{L}{1,4}(?:\/\p{L}{1,2})?|%)?$/u;

/**
 * A figure split into its number and its unit, so a list can set the number large and the unit
 * small. A report's own wording ("3 hours and 20 minutes", "above Mach 5") is not taken apart: it
 * comes back whole as `text`.
 */
export function figureParts(
  display: string,
): { value: string; unit?: string; text?: undefined } | { text: string } {
  const text = grouped(display)
    // Said as part of the figure's standing instead.
    .replace(/\s*\(unit not evidenced\)$/, "")
    .replace(/^(?:approximately|approx\.?|about|roughly)\s+(?=\d)/i, "~")
    .replace(/(?<=\d\s?)km per hour$/i, "km/h");
  const m = PLAIN.exec(text);
  return m ? { value: m[1]!, ...(m[2] ? { unit: m[2] } : {}) } : { text };
}

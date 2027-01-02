import {
  convert,
  normalizeQuantity,
  type NormalizedQuantity,
} from "@/entities/normalization/units";

/**
 * What an analyst typed as a value and, in its own field, a unit. The two are one figure: a unit
 * that is left out of the reading makes "1,500" in miles the attribute's 1,500 km. So on a measured
 * attribute a unit that cannot be read with the value, or that measures something else, is refused.
 * Any other attribute keeps what was typed.
 */
export function typedFigure(
  value: string,
  unit: string,
  { semantic, measuredIn }: { semantic: string; measuredIn: string | undefined },
): { text: string; normalized: NormalizedQuantity | undefined } {
  const read = (text: string) => normalizeQuantity(text, { semantic });
  const typed = value.trim();
  const given = unit.trim();
  const together = given ? `${typed} ${given}` : typed;

  let text = together;
  let normalized = read(together);
  if (!normalized && given) {
    const alone = read(typed);
    const known = read(`1 ${given}`);
    // The unit is written in the value as well ("150 km" and "km").
    const twice = !!alone && alone.unit === known?.unit;
    // The attribute's own unit by its stored name, where that is no unit a text would use ("g_load").
    const own = !known && given.toLowerCase() === measuredIn?.toLowerCase();
    if (measuredIn && !twice && !own)
      throw new Error(
        `“${together}” could not be read as a figure in ${measuredIn}. Check the value, and write the unit in full, for example tonnes or inches.`,
      );
    text = typed;
    normalized = alone;
  }
  const readIn = normalized?.canonicalUnit;
  if (readIn && measuredIn && readIn !== measuredIn && convert(1, readIn, measuredIn) === undefined)
    throw new Error(
      `“${text}” is not a figure in ${measuredIn}, which this attribute is measured in.`,
    );
  return { text, normalized };
}

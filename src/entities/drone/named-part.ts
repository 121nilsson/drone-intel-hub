import { phoneticKey } from "./name-key";
import type { SupplyComponent } from "./types";

/**
 * Whether a component names a part someone could look up, or only says that the system has one.
 * "Engine / motor (Saab 340-based)" and "Engine / motor (Shahed)" are the airframe's name read as
 * the engine's, and "Antennas" is a word. Pure: used to list components, never to change them.
 */

/** Makers that are a description of not knowing the maker, or of several. */
const NO_MAKER = /^unknown|unnamed|unidentified|suppliers?$|^domestic\b|\(cn\)$/i;
/** A designation: letters and digits in one word ("R500", "MD-550", "STM32"). */
const DESIGNATION = /(?<![\p{L}\p{N}])\p{L}{1,8}-?\d{1,4}\p{L}{0,3}(?![\p{L}\p{N}])/gu;

export const isNamedMaker = (name: string | undefined): boolean =>
  !!name?.trim() && !NO_MAKER.test(name.trim());

/** `systemKeys`: phoneticKey of every name in the catalogue, which a designation must not be. */
export function isNamedPart(
  c: Pick<SupplyComponent, "part" | "model" | "category"> & { manufacturer?: string | undefined },
  systemKeys: ReadonlySet<string>,
): boolean {
  if (isNamedMaker(c.manufacturer)) return true;
  // A model that is not an engine's is a name of its own ("Комета"). An engine's is often the
  // airframe, so it has to look like a designation.
  if (c.model?.trim() && c.category !== "propulsion") return true;
  const designations = (c.model?.trim() || c.part).match(DESIGNATION) ?? [];
  return designations.some((d) => !systemKeys.has(phoneticKey(d)));
}

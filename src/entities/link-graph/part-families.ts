import { foldSupplyName } from "@/entities/drone/component-key";
import { DESIGNATION } from "@/entities/drone/named-part";
import { phoneticKey } from "@/entities/drone/name-key";
import type { FamilySort } from "./types";

/**
 * Parts that share a name, put under it. "Kometa-M", "Kometa M12" and "Комета" are written twelve
 * ways and are one maker's family of antennas; that they are is our reading of the name and no
 * report's, so the link is `grouped` and the node says "same part family", never "same part".
 *
 * Two rules. A closed list of names, because grouping on any capitalised word joined parts by
 * "Chinese" and "Global" (2026-12-28). And one designation written with different words around it:
 * "DLE60", "DLE60 engine".
 */

export interface NamedFamily {
  key: string;
  label: string;
  sort: FamilySort | "maker";
  match: RegExp;
}

const word = (source: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?!\\p{L})`, "iu");

export const NAMED_FAMILIES: readonly NamedFamily[] = [
  { key: "kometa", label: "Kometa", sort: "product", match: word("kometa|комет[аиуы]") },
  { key: "jetson", label: "Jetson", sort: "product", match: word("jetson") },
  { key: "raspberry-pi", label: "Raspberry Pi", sort: "product", match: word("raspberry\\s*pi") },
  { key: "susanin", label: "Susanin", sort: "product", match: word("susanin|сусан[іи]н") },
  { key: "starlink", label: "Starlink", sort: "service", match: word("starlink|старл[іи]нк") },
  // A maker and no family: its engines have nothing in common but who built them.
  { key: "telefly", label: "Telefly", sort: "maker", match: word("telefly") },
];

/** Marks, versions and standards: "Mk1", "V2", "Gen3", "USB3" say which of something, not what. */
const NO_DESIGNATION = /^(?:mk|mark|v|ver|gen|type|block|usb|lte|wifi|gps|ip|ddr|h26|x|g|l|e|b)\d/i;

/** "MD-550 clone", "copy of the TJ150": named by what it is not. */
const COPY = word("clones?|cop(?:y|ies)|analog(?:ue)?s?|replica|копі[яїю]|копи[яию]|аналог\\p{L}*");

/** The designations a part's name writes, "F135" for "F135-PW-100", each once. */
export function designationsOf(text: string): string[] {
  const found = text
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}-]+/u)
    .flatMap((token) => token.match(DESIGNATION)?.[0] ?? [])
    .map((d) => d.replace(/-/g, "").toUpperCase());
  return [...new Set(found)].filter((d) => !NO_DESIGNATION.test(d));
}

export interface FamilyName {
  key: string;
  label: string;
  sort: NamedFamily["sort"];
}

/** The family a part's name puts it in. `systemKeys`: names of systems, which are no part's. */
export function familyOf(
  part: { part: string; model?: string | undefined },
  systemKeys: ReadonlySet<string>,
): FamilyName | undefined {
  const text = `${part.part} ${part.model ?? ""}`;
  const named = NAMED_FAMILIES.filter((f) => f.match.test(text));
  if (named.length > 1) return undefined;
  if (named[0]) return { key: named[0].key, label: named[0].label, sort: named[0].sort };
  if (COPY.test(text)) return undefined;
  // "TJ2000A or TRD200": a name with two designations is neither's.
  const designations = designationsOf(text);
  if (designations.length !== 1 || systemKeys.has(phoneticKey(designations[0]!))) return undefined;
  const label = designations[0]!;
  return { key: foldSupplyName(label), label, sort: "designation" };
}

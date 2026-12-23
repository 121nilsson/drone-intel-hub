import { countryCode, countryName } from "@/entities/normalization/country";
import type { Domain, Drone } from "./types";

/**
 * One sentence on what an entry is, who makes it and who reports say uses it, from the stored
 * fields only. What is not settled is said, never filled in. Pure.
 */

const UNMANNED: Record<Domain, string> = {
  Air: "Unmanned aircraft",
  Land: "Unmanned ground vehicle",
  Sea: "Unmanned vessel",
  Multi: "Unmanned system",
};
const PLACE: Record<Domain, string> = {
  Air: "Air",
  Land: "Ground",
  Sea: "Naval",
  Multi: "Multi-domain",
};

type Described = Pick<
  Drone,
  | "domain"
  | "scope"
  | "systemClass"
  | "flightProfile"
  | "manufacturer"
  | "organizationLinks"
  | "operators"
>;

function kindOf(d: Described): string {
  if (d.flightProfile === "ballistic") return "Ballistic missile";
  if (d.systemClass === "payload_ew") return "Payload or electronic-warfare equipment";
  const what =
    d.scope === "unmanned"
      ? UNMANNED[d.domain]
      : d.scope === "counter_uas"
        ? "Counter-drone system"
        : d.systemClass === "effector"
          ? "Missile or munition"
          : `${PLACE[d.domain]} system`;
  const inFamily = what.charAt(0).toLowerCase() + what.slice(1);
  if (d.systemClass === "family")
    return `Family of ${inFamily.endsWith("aircraft") ? inFamily : `${inFamily}s`}`;
  if (d.systemClass === "subsystem") return `Part of a larger ${inFamily}`;
  if (d.scope === "other") return `${what}, not a drone`;
  return what;
}

const NAMED = 3;

function listed(names: readonly string[]): string {
  const rest = names.length - NAMED;
  if (rest > 1) return `${names.slice(0, NAMED).join(", ")} and ${rest} more`;
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

const linkedMakers = (d: Described) =>
  (d.organizationLinks ?? []).filter((l) => l.role === "manufacturer").map((l) => l.name);

export function whatItIs(d: Described): string {
  // The field may list several ("Airbus; Kratos"); the linked organisations spell them again.
  const named = (d.manufacturer ?? "").split(";").concat(d.manufacturer ? [] : linkedMakers(d));
  const makers = [
    ...new Map(
      named
        .map((n) => n.trim())
        .filter((n) => n && !/^unknown$/i.test(n))
        .map((n) => [n.toLowerCase(), n] as const),
    ).values(),
  ];
  // Some entries hold the country in the maker's place.
  const isCountry = makers.length === 1 && /^[A-Z]{2}$/.test(countryCode(makers[0]!));
  const made = makers.length ? ` made ${isCountry ? "in" : "by"} ${listed(makers)}` : "";
  const users = [...new Set(d.operators.map(countryName))];
  return `${kindOf(d)}${made}. ${
    users.length
      ? `Reports name ${listed(users)} as ${users.length === 1 ? "user" : "users"}.`
      : "No user reported."
  }`;
}

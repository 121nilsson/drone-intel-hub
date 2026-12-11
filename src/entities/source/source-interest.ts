import { organizationKey } from "@/entities/drone/types";
import type { SpecClaim } from "@/entities/drone/types";
import { outletKey } from "./outlet-record";
import type { MonitoredSource } from "./types";

/**
 * Whose word a claim is. A figure a source states about its own side's system (a company about its
 * product, a state about its weapon) is a statement with an interest; a figure from a source that
 * speaks for no side, or for another one, is not. It is shown beside the figure and changes no value.
 *
 * Who opposes whom is not data the catalogue has, so there is no "opposing side": a source of a known
 * alignment that is not the system's origin is `third_party`.
 */
export type SourceInterest = "own_side" | "third_party" | "unknown";

/** What a claim needs to know about its source. */
export type SourceProfile = Pick<MonitoredSource, "name" | "kind" | "alignment">;

/** What the system a claim is about says about whose it is. */
export interface SystemSide {
  origin: string;
  manufacturer?: string | undefined;
  organizationLinks?: readonly { name: string; role: string }[] | undefined;
}

/** Profiles by source id and by outlet key, built once from the monitored sources. */
export interface SourceProfiles {
  byId: ReadonlyMap<string, SourceProfile>;
  byOutlet: ReadonlyMap<string, SourceProfile>;
}

export function sourceProfiles(sources: Iterable<MonitoredSource>): SourceProfiles {
  const byId = new Map<string, SourceProfile>();
  const byOutlet = new Map<string, SourceProfile>();
  for (const s of sources) {
    byId.set(s.id, s);
    const key = outletKey(s.name);
    // Feeds of one outlet share a key: the first one named speaks for the outlet.
    if (key && !byOutlet.has(key)) byOutlet.set(key, s);
  }
  return { byId, byOutlet };
}

/**
 * The profile of the source behind a claim: through its dispatch id (`${sourceId}|${externalId}`),
 * else through the outlet its source string names. A claim without a dispatch (reference, seed or
 * analyst) has none.
 */
export function profileOfClaim(
  claim: SpecClaim,
  profiles: SourceProfiles,
): SourceProfile | undefined {
  if (!claim.sourceId) return undefined;
  const id = claim.sourceId.split("|")[0]!;
  const key = outletKey(claim.source);
  return profiles.byId.get(id) ?? (key ? profiles.byOutlet.get(key) : undefined);
}

/** The same company, allowing a suffix on either side ("Baykar" and "Baykar Tech"). */
const sameOrg = (a: string, b: string) => {
  const ka = organizationKey(a);
  const kb = organizationKey(b);
  if (ka === "unknown" || kb === "unknown") return false;
  if (ka === kb) return true;
  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  return short.length >= 4 && long.startsWith(`${short}-`);
};

/** A source's interest in a system, from its profile alone. */
export function sourceInterest(
  profile: SourceProfile | undefined,
  system: SystemSide,
): SourceInterest {
  if (!profile) return "unknown";
  const alignment = profile.alignment?.trim().toUpperCase();
  // "??" is the catalogue's unknown origin (origin-audit.ts), not imported to keep this file leaf-level.
  const known = system.origin && system.origin !== "??";
  const origin = known ? system.origin.trim().toUpperCase() : undefined;
  if (alignment && origin && alignment === origin) return "own_side";
  if (profile.kind === "manufacturer") {
    const names = [
      system.manufacturer,
      ...(system.organizationLinks ?? [])
        .filter((l) => l.role === "manufacturer" || l.role === "developer")
        .map((l) => l.name),
    ];
    if (names.some((n) => n && sameOrg(n, profile.name))) return "own_side";
  }
  // Without a known origin there is no "other" side to be on.
  if (alignment && origin) return "third_party";
  return "unknown";
}

/** The interest of one claim about `system`, through the profile of the source behind it. */
export function claimInterest(
  claim: SpecClaim,
  profiles: SourceProfiles,
  system: SystemSide,
): SourceInterest {
  return sourceInterest(profileOfClaim(claim, profiles), system);
}

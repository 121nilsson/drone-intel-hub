import type { FigureSupport } from "@/entities/drone/consensus";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { claimInterest, profileOfClaim } from "@/entities/source/source-interest";
import { Tag } from "@/shared/ui/primitives";
import { profileLabel, useSourceProfiles } from "./source-profiles";

/** A claim's source: its kind and alignment, and whether it speaks for the system's own side. */
export function SourceProfileTag({ claim, drone }: { claim: SpecClaim; drone?: Drone }) {
  const profiles = useSourceProfiles();
  const profile = profileOfClaim(claim, profiles);
  // Reference, seed and analyst claims have no source profile; there is nothing to say.
  if (!profile) return null;
  const own = drone && claimInterest(claim, profiles, drone) === "own_side";
  return (
    <span
      className={`shrink-0 ${own ? "text-accent" : "opacity-70"}`}
      title={
        own
          ? "This source speaks for the system's own side or maker"
          : "Who is speaking: the source's kind and the country it speaks for"
      }
    >
      {own ? "own side · " : ""}
      {profileLabel(profile.kind, profile.alignment)}
    </span>
  );
}

/** "own-side claim only" beside a figure no third party stands behind. */
export function OwnSideTag({ support }: { support: FigureSupport | undefined }) {
  if (!support?.ownSideOnly) return null;
  return (
    <Tag
      tone="warning"
      className="ml-1"
      title={`Every source that could be placed speaks for this system's own side${
        support.unknown ? `; ${support.unknown} unclassified` : ""
      }`}
    >
      own-side claim only
    </Tag>
  );
}

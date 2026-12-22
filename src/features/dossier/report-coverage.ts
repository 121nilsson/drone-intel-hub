import { newestFirst, postTime, postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { withoutReport } from "@/entities/drone/starting-data";
import type { Drone } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";
import { sourceInterest, type SourceProfiles } from "@/entities/source/source-interest";

const keyOf = (post: RawDispatch) => outletKey(post.sourceName) || post.sourceId;

/** Coverage describes the linked reporting, not votes for a particular specification. */
export function reportCoverage(
  drone: Drone,
  posts: readonly RawDispatch[],
  profiles: SourceProfiles,
) {
  const ids = new Set([drone.id, ...(drone.viewOf ?? [])]);
  const outlets = new Map<string, RawDispatch>();
  let reports = 0;
  for (const post of posts) {
    if (!post.droneIds?.some((id) => ids.has(id))) continue;
    reports++;
    const key = keyOf(post);
    const prev = outlets.get(key);
    if (!prev || postTime(post) > postTime(prev)) outlets.set(key, post);
  }
  const sources = newestFirst([...outlets.values()]).map((post) => {
    const key = keyOf(post);
    const profile = profiles.byId.get(post.sourceId) ?? profiles.byOutlet.get(key);
    return { key, post, interest: sourceInterest(profile, drone) };
  });
  return {
    last: sources[0] ? postedAt(sources[0].post) : "",
    specSources: new Set(
      drone.specs.flatMap((s) => s.claims.flatMap((c) => (withoutReport(c) ? [] : [c.source]))),
    ).size,
    reports,
    sources,
    thirdParty: sources.filter((s) => s.interest === "third_party").length,
    unknown: sources.filter((s) => s.interest === "unknown").length,
  };
}

import type { RawDispatch } from "@/entities/dispatch/types";
import { withoutReport } from "@/entities/drone/starting-data";
import type { Drone } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";
import { sourceInterest, type SourceProfiles } from "@/entities/source/source-interest";
/** Coverage describes the linked reporting, not votes for a particular specification. */
export function reportCoverage(
  drone: Drone,
  posts: readonly RawDispatch[],
  profiles: SourceProfiles,
) {
  const ids = new Set([drone.id, ...(drone.viewOf ?? [])]);
  const outlets = new Map<string, RawDispatch>();
  let last = "";
  let reports = 0;
  for (const post of posts) {
    if (!post.droneIds?.some((id) => ids.has(id))) continue;
    reports++;
    const date = post.publishedAt ?? post.createdAt;
    if (date > last) last = date;
    const key = outletKey(post.sourceName) || post.sourceId;
    const prev = outlets.get(key);
    if (!prev || date > (prev.publishedAt ?? prev.createdAt)) outlets.set(key, post);
  }
  const sources = Array.from(outlets, ([key, post]) => ({
    key,
    post,
    interest: sourceInterest(profiles.byId.get(post.sourceId) ?? profiles.byOutlet.get(key), drone),
  })).sort((a, b) =>
    (b.post.publishedAt ?? b.post.createdAt).localeCompare(a.post.publishedAt ?? a.post.createdAt),
  );
  return {
    last,
    specSources: new Set(
      drone.specs.flatMap((s) => s.claims.flatMap((c) => (withoutReport(c) ? [] : [c.source]))),
    ).size,
    reports,
    sources,
    thirdParty: sources.filter((s) => s.interest === "third_party").length,
    unknown: sources.filter((s) => s.interest === "unknown").length,
  };
}

import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";
import type { SourceProfiles } from "@/entities/source/source-interest";
import type { SystemPostCount } from "@/shared/contracts/store";

/**
 * Who reports about a system, by the side its source is stored with (`MonitoredSource.alignment`).
 * It counts posts that name the system. It says nothing about whether a figure in them is right.
 */
export const REPORT_SIDES = [
  { id: "ukrainian", label: "Ukrainian" },
  { id: "russian", label: "Russian" },
  { id: "independent", label: "Independent" },
  { id: "other", label: "Other country" },
  { id: "unset", label: "Side not set" },
] as const;

export type ReportSide = (typeof REPORT_SIDES)[number]["id"];

export function sideOf(alignment: string | undefined): ReportSide {
  const a = alignment?.trim().toUpperCase();
  if (!a) return "unset";
  if (a === "UA") return "ukrainian";
  if (a === "RU") return "russian";
  return a === "INDEPENDENT" ? "independent" : "other";
}

export interface SideRow {
  id: ReportSide;
  label: string;
  posts: number;
  /** The outlets on this side, most posts first; feeds of one outlet are one. */
  outlets: { name: string; posts: number }[];
}

export interface ReportSides {
  posts: number;
  outlets: number;
  sides: SideRow[];
}

const plainName = (name: string) => name.replace(/\s*\(.*?\)/g, "").trim() || name;

export function reportSides(
  counts: readonly SystemPostCount[],
  profiles: SourceProfiles,
): ReportSides {
  const outlets = new Map<string, { name: string; posts: number; side: ReportSide }>();
  for (const { sourceId, sourceName, posts } of counts) {
    const key = outletKey(sourceName) || sourceId;
    const profile = profiles.byId.get(sourceId) ?? profiles.byOutlet.get(key);
    const side = sideOf(profile?.alignment);
    const known = outlets.get(key);
    if (!known) outlets.set(key, { name: plainName(sourceName) || sourceId, posts, side });
    else {
      known.posts += posts;
      // One feed of an outlet with a stored side speaks for the outlet.
      if (known.side === "unset") known.side = side;
    }
  }
  const all = [...outlets.values()].sort(
    (a, b) => b.posts - a.posts || a.name.localeCompare(b.name),
  );
  const sum = (list: readonly { posts: number }[]) => list.reduce((n, o) => n + o.posts, 0);
  return {
    posts: sum(all),
    outlets: all.length,
    sides: REPORT_SIDES.map(({ id, label }) => {
      const of = all.filter((o) => o.side === id);
      return {
        id,
        label,
        posts: sum(of),
        outlets: of.map(({ name, posts }) => ({ name, posts })),
      };
    }),
  };
}

/** The same counts over the posts this page has loaded, for when the archive cannot be counted. */
export function loadedCounts(
  drone: Pick<Drone, "id" | "viewOf">,
  posts: readonly RawDispatch[],
): SystemPostCount[] {
  const ids = new Set([drone.id, ...(drone.viewOf ?? [])]);
  const counts = new Map<string, SystemPostCount>();
  for (const post of posts) {
    if (!post.droneIds?.some((id) => ids.has(id))) continue;
    const known = counts.get(post.sourceId);
    if (known) known.posts++;
    else
      counts.set(post.sourceId, {
        sourceId: post.sourceId,
        sourceName: post.sourceName,
        posts: 1,
      });
  }
  return [...counts.values()];
}

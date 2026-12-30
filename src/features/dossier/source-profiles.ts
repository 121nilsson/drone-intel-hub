import { useMemo } from "react";
import type { FigureSupport } from "@/entities/drone/consensus";
import { independenceContext } from "@/entities/drone/independence-context";
import { sourceProfiles, type SourceProfiles } from "@/entities/source/source-interest";
import type { MonitoredSource } from "@/entities/source/types";
import { useSources } from "@/shared/infra/use-services";

// The profiles of one list of sources, built once however many chips ask.
const cache = new WeakMap<readonly MonitoredSource[], SourceProfiles>();

export function useSourceProfiles(): SourceProfiles {
  const sources = useSources();
  let profiles = cache.get(sources);
  if (!profiles) {
    profiles = sourceProfiles(sources);
    cache.set(sources, profiles);
  }
  return profiles;
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** Names for the outlets a report says it took its content from. */
export function useOutletNames(): ReadonlyMap<string, string> {
  const sources = useSources();
  return useMemo(() => independenceContext(sources, undefined).names ?? NO_NAMES, [sources]);
}

/** What a reader sees for who is speaking: "milblogger · RU", or "unclassified". */
export function profileLabel(kind: string | undefined, alignment: string | undefined): string {
  if (!kind && !alignment) return "unclassified";
  return [kind, alignment].filter(Boolean).join(" · ");
}

/** "3 independent sources, 2 third-party" for the detail line; unclassified ones are listed. */
export function supportDetail(support: FigureSupport | undefined): string {
  if (!support) return "";
  const parts = [
    `${support.independent} independent source${support.independent === 1 ? "" : "s"}`,
    `${support.thirdParty} third-party`,
  ];
  if (support.unknown) parts.push(`${support.unknown} unclassified`);
  return parts.join(", ");
}

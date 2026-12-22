import { isSuspectPost } from "@/entities/dispatch/injection-scan";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Incident } from "@/entities/incident/types";

/**
 * Feed status filter tabs plus the URL codec for the feed's filters. Like the catalog, the feed
 * view (status tab, source pick) is shareable state — an analyst pastes "what happened on this
 * channel today" into a chat without describing their tab settings.
 */
export const DISPATCH_FILTERS = [
  "all",
  "pending",
  "processed",
  "irrelevant",
  "failed",
  "duplicate",
] as const;
export type DispatchFilter = (typeof DISPATCH_FILTERS)[number];

export interface FeedState {
  day?: string;
  q: string;
  status: DispatchFilter;
  sourceId: string;
  /** Only posts that carry an injection flag no analyst has cleared. */
  flagged: boolean;
  /** Only posts that report an event the Events page lists. */
  events: boolean;
}

const FILTERS: DispatchFilter[] = [...DISPATCH_FILTERS];

/** Validate the URL search into shallow params; anything unknown is dropped wholesale. */
export function parseFeedSearchParams(s: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof s["day"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s["day"])) out["day"] = s["day"];
  if (typeof s["q"] === "string" && s["q"]) out["q"] = s["q"];
  if (typeof s["status"] === "string" && (FILTERS as string[]).includes(s["status"]))
    out["status"] = s["status"];
  if (typeof s["source"] === "string" && s["source"]) out["source"] = s["source"];
  if (s["flagged"] === "1" || s["flagged"] === 1 || s["flagged"] === true) out["flagged"] = "1";
  if (s["events"] === "1" || s["events"] === 1 || s["events"] === true) out["events"] = "1";
  return out;
}

export function fromFeedParams(p: Record<string, string>): FeedState {
  return {
    ...(p["day"] ? { day: p["day"] } : {}),
    q: p["q"] ?? "",
    status: (FILTERS.find((f) => f === p["status"]) ?? "all") as DispatchFilter,
    sourceId: p["source"] ?? "",
    flagged: p["flagged"] === "1",
    events: p["events"] === "1",
  };
}

export function toFeedSearch(state: FeedState): Record<string, string> {
  const out: Record<string, string> = {};
  if (state.day) out["day"] = state.day;
  if (state.q) out["q"] = state.q;
  if (state.status !== "all") out["status"] = state.status;
  if (state.sourceId) out["source"] = state.sourceId;
  if (state.flagged) out["flagged"] = "1";
  if (state.events) out["events"] = "1";
  return out;
}

/** The incidents each post reports, by the post's id. */
export function incidentsByPost(incidents: readonly Incident[]): Map<string, Incident[]> {
  const out = new Map<string, Incident[]>();
  for (const i of incidents)
    for (const id of new Set(i.reports.map((r) => r.postId))) {
      if (!id) continue;
      const of = out.get(id);
      if (of) of.push(i);
      else out.set(id, [i]);
    }
  return out;
}

/** Flagged and not cleared by an analyst: the posts the "flagged" filter lists. */
export const isFlaggedPost = (d: Pick<RawDispatch, "injectionSuspect" | "injectionReview">) =>
  isSuspectPost(d);

export const countFlagged = (posts: Iterable<RawDispatch>): number => {
  let n = 0;
  for (const d of posts) if (isFlaggedPost(d)) n++;
  return n;
};

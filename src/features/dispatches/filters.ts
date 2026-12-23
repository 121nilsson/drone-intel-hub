import { isSuspectPost } from "@/entities/dispatch/injection-scan";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Incident } from "@/entities/incident/types";
import type { DetectedLanguage } from "@/entities/normalization/language";

/**
 * Feed status filter tabs plus the URL codec for the feed's filters. Like the catalog, the feed
 * view (status tab, source pick) is shareable state — an analyst pastes "what happened on this
 * channel today" into a chat without describing their tab settings.
 */
export const DISPATCH_FILTERS = [
  "processed",
  "pending",
  "irrelevant",
  "duplicate",
  "failed",
  "all",
] as const;
export type DispatchFilter = (typeof DISPATCH_FILTERS)[number];

/** What a tab is called; the first is what the feed opens on. */
export const FILTER_LABEL: Record<DispatchFilter, string> = {
  processed: "relevant",
  pending: "waiting",
  irrelevant: "not relevant",
  duplicate: "duplicates",
  failed: "failed",
  all: "all",
};

/** What a post gave the catalogue. */
export const GAVE = ["figure", "event", "nothing"] as const;
export type Gave = (typeof GAVE)[number];

export const FEED_LANGUAGES = ["en", "uk", "ru", "unknown"] as const satisfies DetectedLanguage[];

/** Days back a period filter reaches; absent is every loaded post. */
export const PERIODS = [1, 7] as const;
export type Period = (typeof PERIODS)[number];

export interface FeedState {
  day?: string;
  q: string;
  status: DispatchFilter;
  sourceId: string;
  /** Only posts that carry an injection flag no analyst has cleared. */
  flagged: boolean;
  language?: DetectedLanguage;
  period?: Period;
  gave?: Gave;
}

/**
 * The tab a view without one opens on. The feed itself opens on the relevant posts; a link that
 * looks for a post, a day or flagged posts must find them whatever became of them.
 */
const impliedStatus = (s: Pick<FeedState, "q" | "day" | "flagged" | "gave">): DispatchFilter =>
  s.q || s.day || s.flagged || s.gave === "event" ? "all" : "processed";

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
  const language = FEED_LANGUAGES.find((l) => l === s["language"]);
  if (language) out["language"] = language;
  const period = PERIODS.find((p) => String(p) === String(s["period"]));
  if (period) out["period"] = String(period);
  const gave = GAVE.find((g) => g === s["gave"]);
  if (gave) out["gave"] = gave;
  // How a link saved before "gave" existed asked for the posts with an event.
  else if (s["events"] === "1" || s["events"] === 1 || s["events"] === true) out["gave"] = "event";
  return out;
}

export function fromFeedParams(p: Record<string, string>): FeedState {
  const language = FEED_LANGUAGES.find((l) => l === p["language"]);
  const period = PERIODS.find((d) => String(d) === p["period"]);
  const gave = GAVE.find((g) => g === p["gave"]);
  const state = {
    ...(p["day"] ? { day: p["day"] } : {}),
    q: p["q"] ?? "",
    sourceId: p["source"] ?? "",
    flagged: p["flagged"] === "1",
    ...(language ? { language } : {}),
    ...(period ? { period } : {}),
    ...(gave ? { gave } : {}),
  };
  return { ...state, status: FILTERS.find((f) => f === p["status"]) ?? impliedStatus(state) };
}

export function toFeedSearch(state: FeedState): Record<string, string> {
  const out: Record<string, string> = {};
  if (state.day) out["day"] = state.day;
  if (state.q) out["q"] = state.q;
  if (state.status !== impliedStatus(state)) out["status"] = state.status;
  if (state.sourceId) out["source"] = state.sourceId;
  if (state.flagged) out["flagged"] = "1";
  if (state.language) out["language"] = state.language;
  if (state.period) out["period"] = String(state.period);
  if (state.gave) out["gave"] = state.gave;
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

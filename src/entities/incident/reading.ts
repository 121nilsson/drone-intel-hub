import { isSuspectPost } from "@/entities/dispatch/injection-scan";
import { postedAt } from "@/entities/dispatch/post-time";
import type { DispatchStatus, RawDispatch } from "@/entities/dispatch/types";
import { UNTRUSTED_RULE, untrusted } from "@/entities/dispatch/untrusted-text";
import { fold } from "@/entities/drone/verification-evidence";
import { hasIncidentWords } from "./incident-words";
import { INCIDENT_WEAPONS, isIncidentKind, type IncidentWeapon, type ReadIncident } from "./types";

/**
 * The incident reader: which posts it is shown, what it is asked, and what of its answer is kept.
 * Pure. The model only copies: the quote, the place, the launch place and the date must each stand
 * in the post, and no coordinate is asked for or taken.
 */

/** Bump when the prompt or the parser changes what is read: the controls are then asked again. */
export const INCIDENT_PROMPT_VERSION = "incident-2";
/** The most incidents one post may give. A daily digest names more; one post is one outlet's word. */
export const MAX_INCIDENTS_PER_POST = 8;
/** Nine in ten posts are under 4,000 characters; the rest are digests and transcripts. */
export const MAX_POST_CHARS = 8_000;
const MAX_PLACE_CHARS = 160;
const MAX_DATE_CHARS = 80;

export type IncidentPost = Pick<
  RawDispatch,
  | "id"
  | "text"
  | "status"
  | "droneIds"
  | "publishedAt"
  | "createdAt"
  | "injectionSuspect"
  | "injectionReview"
>;

/**
 * Which posts the reader is shown. All three groups were measured on 2026-12-22 (posts of the last
 * 14 days, judged by hand): posts with a system hold strikes the main extraction leaves out because
 * they are not that system's, and posts the relevance gate turned away report strikes in one line.
 * In 50 posts of each, 54 and 18 incidents were read and none was invented.
 */
export interface ReadScope {
  /** `irrelevant` posts name no weapon system to the relevance gate and can still report a strike. */
  statuses: readonly DispatchStatus[];
  /** Also posts that name a catalogued system, whose incidents the main extraction files. */
  namedToo: boolean;
}
export const READ_SCOPE: ReadScope = { statuses: ["processed", "irrelevant"], namedToo: true };

/** Whether a post is worth the call: in scope, not flagged, and worded like an incident. */
export const wantsReading = (post: IncidentPost, scope: ReadScope = READ_SCOPE): boolean =>
  scope.statuses.includes(post.status) &&
  !isSuspectPost(post) &&
  (scope.namedToo || !post.droneIds?.length) &&
  hasIncidentWords(post.text);

const SYSTEM = `You list the incidents a post reports. An incident is one thing that happened at a named place:
- strike: a place, object or person there was hit or attacked with a drone, missile, bomb or artillery
- shootdown: a drone, missile or aircraft was shot down or intercepted there
- sighting: a drone was seen over or near the place, and nothing was hit
- capture: a drone, weapon or vehicle was captured there

Not incidents: threats and warnings, plans, exercises and tests, trade fairs, anniversaries and history, a report the post says is false, general commentary, totals and reviews of a period (also when they name the places), accidents, arson, explosions the post does not call an attack, launches or explosions that were only heard, ground advances and captured villages, and anything the post gives no place for. A country alone is not a place. Most posts hold none: then the list is empty.

One entry per place that was hit. Several buildings or details in one town are one entry. A place that is only mentioned (where someone spoke, where a unit is from) is not an entry.

Answer with JSON only:
{"incidents":[{"kind":"strike|shootdown|sighting|capture","weapon":"drone|missile|artillery|other|not_stated","place":string|null,"launchPlace":string|null,"country":string|null,"date":string|null,"quote":string}]}
- place: where it hit or happened, copied from the post letter for letter in one unbroken piece, with the object and its town or region when they stand together. Keep the post's language and word endings.
- launchPlace: where it was launched from, copied the same way. Never put a launch place in place; when only the launch place is given, place is null.
- weapon: what was used in the attack; for a shootdown or a capture, what was shot down or captured. not_stated when the post does not say.
- country: ISO 3166 two-letter code of the country the place is in.
- date: the post's own words for when it happened, copied; null when it gives none.
- quote: one short passage that states the incident, copied letter for letter.
At most ${MAX_INCIDENTS_PER_POST} entries, the most specific places first.

${UNTRUSTED_RULE}`;

export function incidentPrompt(post: Pick<RawDispatch, "text" | "publishedAt" | "createdAt">): {
  system: string;
  prompt: string;
} {
  const day = postedAt(post).slice(0, 10);
  return {
    system: SYSTEM,
    prompt: `${day ? `Post published ${day}.\n` : ""}${untrusted(post.text.slice(0, MAX_POST_CHARS), "post")}`,
  };
}

const words = (v: unknown, max: number): string | undefined => {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s && s.length <= max && /\p{L}|\d/u.test(s) ? s : undefined;
};

/** A feed's HTML entities and the kinds of quotation mark and dash: a model writes them out. */
const readable = (s: string) =>
  fold(
    s
      .replace(/&#(\d{2,6});/g, (m, n: string) =>
        Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : m,
      )
      .replace(/&#x([0-9a-f]{2,5});/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&(?:quot|[lr]dquo|laquo|raquo);|[“”„«»]/g, '"')
      .replace(/&(?:apos|[lr]squo);|[‘’ʼ`]/g, "'")
      .replace(/&[mn]dash;|[–—‑−]/g, "-"),
  );

/**
 * The incidents in a model's answer that the post bears out. Undefined when the answer has no list
 * at all, which is a failed reading and not "no incident". An entry whose quote or place is not in
 * the post is dropped; a date or a launch place that is not is taken off it.
 */
export function readIncidentReply(reply: unknown, text: string): ReadIncident[] | undefined {
  const list = (reply as { incidents?: unknown } | null | undefined)?.incidents;
  if (!Array.isArray(list)) return undefined;
  const post = readable(text);
  const inPost = (s: string | undefined) => !!s && post.includes(readable(s));
  const out = new Map<string, ReadIncident>();
  for (const raw of list as (Record<string, unknown> | null)[]) {
    const kind = String(raw?.["kind"] ?? "").toLowerCase();
    const quote = words(raw?.["quote"], MAX_POST_CHARS);
    if (!raw || !isIncidentKind(kind) || !quote || !inPost(quote)) continue;
    const place = words(raw["place"], MAX_PLACE_CHARS);
    if (raw["place"] && !inPost(place)) continue;
    const launch = words(raw["launchPlace"], MAX_PLACE_CHARS);
    const launchPlace = inPost(launch) ? launch : undefined;
    if (!place && !launchPlace) continue;
    const weapon = INCIDENT_WEAPONS.find((w) => w === raw["weapon"]) ?? ("not_stated" as const);
    const country = /^[A-Z]{2}$/.exec(String(raw["country"] ?? "").toUpperCase())?.[0];
    const date = words(raw["date"], MAX_DATE_CHARS);
    const item: ReadIncident = {
      kind,
      weapon: weapon satisfies IncidentWeapon,
      ...(place ? { place } : {}),
      ...(launchPlace && launchPlace !== place ? { launchPlace } : {}),
      ...(country ? { country } : {}),
      ...(date && inPost(date) ? { dateLabel: date } : {}),
      quote,
    };
    const key = [kind, readable(place ?? `from ${launchPlace}`), item.dateLabel ?? ""].join("|");
    if (!out.has(key)) out.set(key, item);
  }
  return [...out.values()].slice(0, MAX_INCIDENTS_PER_POST);
}

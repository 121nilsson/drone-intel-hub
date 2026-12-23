import { hasBriefableEvidence, hasPoisonedBrief, NOT_TEXT } from "@/entities/drone/brief-text";
import type { Drone } from "@/entities/drone/types";
import { sanitizeText } from "@/shared/infra/json-sanitize";
import { humanizeBriefItem, parseModelJson, stripPointerNotation } from "@/shared/infra/model-json";
import { buildSystemEvidenceDigest } from "@/shared/infra/system-evidence-digest";
import { UNTRUSTED_RULE, untrusted } from "@/shared/infra/untrusted-text";

/**
 * The dossier brief, in one place the page and the server job both use: what the model is asked,
 * how its reply is read, and when a stored brief is out of date. Pure: no server import, so the
 * browser and the scheduled job reach the same answer for the same entry.
 */

export type DossierBrief = NonNullable<Drone["llmBrief"]>;

/**
 * Who writes a brief that is missing or out of date: the hourly job, the page when someone opens
 * it, or nobody until a person presses the button. The switch `brief_refresh` off is always
 * "button": turned off to save tokens, it used to hand the same spending to whoever opened a page.
 */
export type BriefWriter = "job" | "page" | "button";

export function briefWriter(switchOn: boolean, jobCanRun: boolean): BriefWriter {
  if (!switchOn) return "button";
  return jobCanRun ? "job" : "page";
}

/**
 * The dossier brief. The digest is machine notation, and models of every size parrot it back as
 * unreadable paths ("specifications.wingspan.claims[0].value") unless the prompt names that
 * failure explicitly - so it does, and the parser still scrubs notation that slips through
 * (model-json's humanizeBriefItem).
 */
export const SYSTEM_SUMMARY_SYSTEM =
  "You are a defense-system analyst writing the dossier brief of an entry in a systems " +
  "catalogue. The user message is an internal evidence digest in JSON notation: its keys, field " +
  "names and array indexes (system.id, specifications.range.claims[0].value, " +
  "specifications[0].label ...) are machine references - never copy them, in parentheses or " +
  "otherwise, into anything you write. " +
  "Return ONLY one JSON object with the keys overview, verified, caveats, provenance, nextChecks. " +
  "overview: 2-4 plain sentences on what the system appears to be and how this catalogue " +
  "documents it. Prose, never a list. " +
  "verified: one item per supported fact, each a complete readable sentence that states the fact " +
  'and names its source naturally, like "Wikipedia infobox gives a 2.5 m wingspan" or ' +
  '"Euromaidan Press (2026-10-11) reports a 10 kg warhead". The entry\'s own record - id, name, ' +
  "domain, origin - is the dossier's header, not a fact; never list it as an item. " +
  "caveats: what is disputed, single-sourced, low-confidence or unverified, in the same wording. " +
  "provenance: one item per source you actually used: outlet or feed name, optionally with a " +
  "date or URL. No field lists, no paths. " +
  "nextChecks: 1-3 concrete verifications still missing. " +
  "Keep every item short. Use only the supplied data; do not invent facts. " +
  UNTRUSTED_RULE;

/** The system prompt and the user prompt the brief is generated from. */
export function briefRequest(
  drone: Drone,
  digest = buildSystemEvidenceDigest(drone),
): { system: string; prompt: string } {
  return {
    system: SYSTEM_SUMMARY_SYSTEM,
    // The digest holds quotes and source names copied from posts, so it is fenced as untrusted text.
    prompt: "SYSTEM EVIDENCE DIGEST:\n" + untrusted(JSON.stringify(digest), "digest"),
  };
}

const OVERVIEW_MAX = 1500;
const ITEM_MAX = 500;

/**
 * Text, read from text only. A string is taken as is. An object or array (a model that nested
 * what it was asked to write flat) gives its string leaves joined, when that is bounded prose;
 * anything else is not text and gives null. `String(object)` is never used: it wrote
 * "[object Object]" into 22 stored briefs.
 */
function textOf(v: unknown, max: number): string | null {
  let text: string;
  if (typeof v === "string") text = v;
  else if (typeof v === "number" && Number.isFinite(v)) text = String(v);
  else if (v && typeof v === "object") {
    const leaves: string[] = [];
    const walk = (x: unknown, depth: number) => {
      if (typeof x === "string") leaves.push(x.trim());
      else if (depth < 4 && x && typeof x === "object")
        for (const y of Object.values(x)) walk(y, depth + 1);
    };
    walk(v, 0);
    text = leaves.filter(Boolean).join(" ");
    if (text.length > max) return null;
  } else return null;
  return text.includes(NOT_TEXT) ? null : text;
}

/** List items an analyst reads; notation lines the model copied off the digest drop here. */
const items = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.flatMap((x) => {
        const text = textOf(x, ITEM_MAX);
        const item = text === null ? undefined : humanizeBriefItem(sanitizeText(text));
        return item && !item.includes(NOT_TEXT) ? [item] : [];
      })
    : [];

/**
 * The structured brief a reply carries, or null when the reply is not the JSON object asked for or
 * its overview is empty. The recovered-object parse is the shared one: models that fence or
 * thought-wrap their JSON used to have the whole blob stored as the brief.
 */
export function parseBriefReply(content: string): DossierBrief | null {
  const brief = readObject(content);
  return brief && brief.overview ? brief : null;
}

function readObject(content: string): DossierBrief | null {
  const parsed = parseModelJson(content);
  if (!parsed) return null;
  // An overview that is not text makes the reply unparsed, so the previous brief stays.
  const overview = textOf(parsed["overview"] ?? "", OVERVIEW_MAX);
  if (overview === null) return null;
  return {
    overview: stripPointerNotation(sanitizeText(overview.trim())),
    verified: items(parsed["verified"]),
    caveats: items(parsed["caveats"]),
    provenance: items(parsed["provenance"]),
    nextChecks: items(parsed["nextChecks"]),
  };
}

/**
 * What the page stores when a reply does not parse: the model's prose as the overview. The server
 * job stores nothing in that case (`parseBriefReply` is null) and the previous brief stays.
 */
export function proseBrief(content: string): DossierBrief {
  return {
    overview: sanitizeText(content.trim()),
    verified: [],
    caveats: [],
    provenance: [],
    nextChecks: [],
  };
}

/** Every reply read the way the dossier always read it: the object when there is one, else prose. */
export function readBriefReply(content: string): DossierBrief {
  return readObject(content) ?? proseBrief(content);
}

export type BriefState =
  /** No brief yet. */
  | "missing"
  /** The facts the brief was written from have changed, or it is a parser failure. */
  | "changed"
  /** The same facts, so the same brief: rewriting it would be spend for nothing. */
  | "unchanged"
  /** Nothing a brief could say (no claims, reports, components, timeline or summary). */
  | "empty";

export interface BriefStatus {
  state: BriefState;
  /** The fingerprint of the entry's facts now; what a new brief is stamped with. */
  fingerprint: string;
  /** True when a brief should be (re)written: missing or changed. */
  needsWork: boolean;
}

/**
 * Whether the entry's brief is out of date. The fingerprint of the facts decides; age does not,
 * because the same evidence gives the same brief. A brief whose overview is a fenced or raw JSON
 * blob is the earlier parser's failure, not a brief, and counts as changed.
 */
export function briefStatus(
  drone: Drone,
  { fingerprint } = buildSystemEvidenceDigest(drone),
): BriefStatus {
  const blob =
    !!drone.llmBrief &&
    !drone.llmBrief.verified.length &&
    /^\s*(```|\{|\[)/.test(drone.llmBrief.overview);
  // Nothing to brief: a brief about the header alone is filler (and a stored "[object Object]" on
  // such an entry is dropped by the repair, not rewritten).
  const state: BriefState = !hasBriefableEvidence(drone)
    ? "empty"
    : !drone.llmSummary || hasPoisonedBrief(drone)
      ? "missing"
      : drone.llmSummaryFingerprint !== fingerprint || blob
        ? "changed"
        : "unchanged";
  return { state, fingerprint, needsWork: state === "missing" || state === "changed" };
}

/** The fields a finished brief sets on the stored entry. */
export function briefFields(brief: DossierBrief, fingerprint: string, at: string) {
  return {
    llmSummary: brief.overview,
    llmBrief: brief,
    llmSummaryGeneratedAt: at,
    llmSummaryFingerprint: fingerprint,
  };
}

/** The newest date a report put on a claim of this entry, in ms; undefined when none has one. */
export function latestReportAt(drone: Drone): number | undefined {
  let latest: number | undefined;
  for (const spec of drone.specs)
    for (const claim of spec.claims) {
      const t = Date.parse(claim.date);
      if (Number.isFinite(t) && (latest === undefined || t > latest)) latest = t;
    }
  return latest;
}

/**
 * What the brief says is still to be verified for an entry, with the entry's id: the input a later
 * gap-collection loop reads. Empty when the entry has no brief; blank and repeated lines dropped.
 */
export function openNextChecks(drone: Drone): { droneId: string; checks: string[] } {
  const seen = new Set<string>();
  const checks = (drone.llmBrief?.nextChecks ?? []).flatMap((c) => {
    const line = c.trim();
    const key = line.toLowerCase();
    if (!line || seen.has(key)) return [];
    seen.add(key);
    return [line];
  });
  return { droneId: drone.id, checks };
}

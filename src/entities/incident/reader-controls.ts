import { fold } from "@/entities/drone/verification-evidence";
import { CONTROL_POSTS, type ControlPost } from "./reader-control-posts";
import type { ReadIncident } from "./types";

/**
 * What decides whether the incident reader may write: its answers to posts whose answer is known.
 * The newest answer to each control counts, so asking a few again every day keeps the measure
 * current and a reader that gets worse stops itself. Pure.
 */

/** At least this share of the incident posts must be read right. */
export const CONTROL_FOUND_SHARE = 0.8;
/** At most this many traps may give an incident at a place. */
export const CONTROL_MAX_INVENTED = 1;

const isTrap = (c: ControlPost) => c.expect.length === 0;

/**
 * A trap is right when nothing is placed: one that only names launch sites may still say so. An
 * incident post is right when each of its incidents is found with its kind and its place.
 */
export const controlRight = (c: ControlPost, items: readonly ReadIncident[]): boolean =>
  isTrap(c)
    ? items.every((i) => !i.place)
    : c.expect.every((e) =>
        items.some((i) => i.kind === e.kind && !!i.place && fold(i.place).includes(fold(e.place))),
      );

export interface ControlAnswer {
  controlId: string;
  right: boolean;
  askedAt: string;
}

export interface IncidentReaderStanding {
  /** Every control has an answer and both bars hold. Only then does the reader write. */
  passed: boolean;
  answered: number;
  controls: number;
  /** Incident posts read right, of those asked. */
  found: number;
  incidentPosts: number;
  /** Traps that gave an incident at a place, of those asked. */
  invented: number;
  traps: number;
  /** What the reader got wrong, in words. */
  failed: string[];
}

export function incidentReaderStanding(answers: readonly ControlAnswer[]): IncidentReaderStanding {
  const byId = new Map(answers.map((a) => [a.controlId, a]));
  const asked = CONTROL_POSTS.flatMap((control) => {
    const answer = byId.get(control.id);
    return answer ? [{ control, right: answer.right }] : [];
  });
  const incidents = asked.filter((a) => !isTrap(a.control));
  const traps = asked.filter((a) => isTrap(a.control));
  const found = incidents.filter((a) => a.right).length;
  const invented = traps.filter((a) => !a.right).length;
  return {
    passed:
      asked.length === CONTROL_POSTS.length &&
      found >= CONTROL_FOUND_SHARE * incidents.length &&
      invented <= CONTROL_MAX_INVENTED,
    answered: asked.length,
    controls: CONTROL_POSTS.length,
    found,
    incidentPosts: incidents.length,
    invented,
    traps: traps.length,
    failed: asked.filter((a) => !a.right).map((a) => `${a.control.id}: ${a.control.what}`),
  };
}

/** Asked again a day, once every control has an answer. */
const PER_DAY = 4;
const DAY_MS = 86_400_000;

/** The controls to ask now: every one without an answer, else the oldest few of the day. */
export function controlsDue(answers: readonly ControlAnswer[], now: number): ControlPost[] {
  const byId = new Map(answers.map((a) => [a.controlId, Date.parse(a.askedAt)]));
  const missing = CONTROL_POSTS.filter((c) => !byId.has(c.id));
  if (missing.length) return missing;
  const askedToday = [...byId.values()].filter((t) => now - t < DAY_MS).length;
  return [...CONTROL_POSTS]
    .filter((c) => now - byId.get(c.id)! >= DAY_MS)
    .sort((a, b) => byId.get(a.id)! - byId.get(b.id)!)
    .slice(0, Math.max(0, PER_DAY - askedToday));
}

import { isGenericAlias } from "./alias-policy";
import { carriedHistory, cooldownOver, withdrawal } from "./reapply";
import { ORGANISATION, retiredNameKeys } from "./queue-standing";
import { SEED_DRONES } from "./seed";
import { retiredInForce } from "./identity-group";
import type { Candidate, Drone, EntryRetiredAuto } from "./types";

export { retiredInForce, retiredNameKeys };

/**
 * Whether an entry already in the catalogue is one whose name today's rules say is not a system:
 * the rules that keep such a name out on its way in (an organisation, unit or outlet word; a bare
 * class phrase such as "Droni") applied to what was promoted before they existed. Pure: the loop
 * (shared/infra/identity/retire-promotion.server.ts) passes the stored catalogue and candidates.
 *
 * Retiring is a redirect to nowhere: the entry is left out of `catalogueView` and nothing is moved,
 * re-filed or deleted, so clearing the marker brings everything back. It is therefore safe to do
 * unattended, and it is withdrawn when the name stops failing or the entry gains a protection.
 *
 * Nothing here reads a model, a report or a count of reports: the name alone decides, and every
 * protection is a fact an analyst or an earlier loop wrote on the record.
 */

export const RETIRE_AUTO_CATEGORY = "retire:auto";

export type RetireRule = EntryRetiredAuto["rule"];

export interface NameFailure {
  rule: RetireRule;
  reason: string;
}

/**
 * Longest a class phrase may be to retire an entry. Measured on the live catalogue: a longer one
 * ("Naval Strike Missile") is a real system whose words happen to be capability words and a head
 * noun, and no list of words can tell it from "Combat Unmanned Ground System".
 */
export const GENERIC_MAX_WORDS = 2;

const wordCount = (name: string) => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).length;

/** The rule a single name fails, from the definitions the Queue and the alias intake already use. */
export function nameFailure(name: string): NameFailure | undefined {
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  if (ORGANISATION.test(trimmed))
    return {
      rule: "organisation",
      reason: `"${trimmed}" reads as an organisation, a unit or an outlet, not a piece of equipment`,
    };
  if (wordCount(trimmed) <= GENERIC_MAX_WORDS && isGenericAlias(trimmed))
    return {
      rule: "generic",
      reason: `"${trimmed}" is a bare class phrase (it names a kind of system, not one system)`,
    };
  return undefined;
}

/**
 * The failure of an entry's names: its name fails, and its Cyrillic name, when it has one, fails
 * too (one distinctive name is enough for it to be a system). Names the Queue has learned not to
 * promote are not a rule here: measured on the live catalogue they include F-16 and Patriot.
 */
export function entryNameFailure(d: Pick<Drone, "name" | "cyrillic">): NameFailure | undefined {
  const own = nameFailure(d.name);
  if (!own) return undefined;
  if (d.cyrillic?.trim() && !nameFailure(d.cyrillic)) return undefined;
  return own;
}

export interface RetireContext {
  /** The stored documents (not a view). */
  stored: readonly Drone[];
  candidates: readonly Candidate[];
  now?: number;
}

const SEED_IDS = new Set(SEED_DRONES.map((d) => d.id));

/** Whether an analyst promoted a candidate into the entry (or merged one into it). */
const analystPlaced = (d: Drone, candidates: readonly Candidate[]) =>
  candidates.some(
    (c) =>
      c.resolvedInto === d.id &&
      c.resolvedBy === "analyst" &&
      (c.status === "promoted" || c.status === "merged"),
  );

/**
 * The first protection that keeps an entry from being retired, as a sentence; undefined when none
 * holds. An analyst's word, a seed or reference entry, a merge, a stored link to another entry, and
 * an earlier restore by an analyst all protect.
 */
export function retireProtection(d: Drone, ctx: RetireContext): string | undefined {
  if (d.retireReview) return "an analyst restored it before";
  if (SEED_IDS.has(d.id)) return "it is a seed entry";
  if (d.reference) return "it carries a reference";
  if (d.classReview) return "an analyst set its class";
  if (d.originReview) return "an analyst set its origin";
  if (d.mergeReview || d.splitReview || d.mergeUndone?.by === "analyst")
    return "an analyst ruled on a merge or split of it";
  if (d.distinctFrom?.length) return "an analyst marked it as different from another entry";
  if (d.specs.some((s) => s.claims.some((c) => c.review)))
    return "an analyst reviewed a claim of it";
  if (d.aliasClaims?.some((c) => c.review)) return "an analyst reviewed an alias of it";
  if (d.relations?.some((r) => r.review)) return "an analyst reviewed a relation of it";
  if (analystPlaced(d, ctx.candidates)) return "an analyst promoted a candidate into it";
  if (d.mergedInto || d.mergeAuto || d.splitAuto)
    return "it is, or was, a merge donor or a split product";
  if (ctx.stored.some((o) => o.mergedInto === d.id)) return "it is a merge keeper";
  if (d.variantOfId || d.variantIds?.length) return "it is linked as a variant";
  if (d.relations?.some((r) => r.status !== "rejected")) return "it has a stored relation";
  for (const o of ctx.stored) {
    if (o.id === d.id) continue;
    if (o.variantOfId === d.id || o.variantIds?.includes(d.id))
      return "another entry is its variant";
    if (o.relations?.some((r) => r.targetSystemId === d.id && r.status !== "rejected"))
      return "another entry has a stored relation to it";
  }
  return undefined;
}

export interface RetireGate {
  pass: boolean;
  failure?: NameFailure;
  /** The protection that held, or why a withdrawn retirement may not come back yet. */
  block?: string;
}

/** The decision for one stored entry. */
export function retireGate(d: Drone, ctx: RetireContext): RetireGate {
  const failure = entryNameFailure(d);
  if (!failure) return { pass: false };
  const block = retireProtection(d, ctx);
  if (block) return { pass: false, failure, block };
  if (d.retiredAuto?.revokedAt && !cooldownOver(d.retiredAuto, ctx.now ?? Date.now()))
    return { pass: false, failure, block: "a retirement of it was withdrawn a short while ago" };
  return { pass: true, failure };
}

/** The entry retired, with the marker carrying the flaps of an earlier withdrawal. */
export function withRetirement(d: Drone, failure: NameFailure, at: string): Drone {
  const auto: EntryRetiredAuto = {
    at,
    rule: failure.rule,
    reason: failure.reason,
    name: [d.name, d.cyrillic].filter(Boolean).join(" / "),
    checkedAt: at,
    ...carriedHistory(d.retiredAuto, 0),
  };
  return { ...d, retiredAuto: auto, updatedAt: at };
}

/**
 * Take a retirement back: the marker stays with `revokedAt` and the reason, so a later run reads the
 * cool-down. Undefined when there is no retirement in force.
 */
export function withdrawRetirement(d: Drone, reason: string, at: string): Drone | undefined {
  if (!retiredInForce(d)) return undefined;
  const auto = d.retiredAuto!;
  return {
    ...d,
    retiredAuto: { ...auto, ...withdrawal(auto, 0, at), revokedReason: reason.slice(0, 300) },
    updatedAt: at,
  };
}

/** An analyst restores the entry: the retirement is revoked and the loop never retires it again. */
export function restoredByAnalyst(d: Drone, at: string): Drone | undefined {
  if (!retiredInForce(d)) return undefined;
  const auto = d.retiredAuto!;
  return {
    ...d,
    retiredAuto: { ...auto, revokedAt: at, revokedReason: "an analyst restored it" },
    retireReview: { verdict: "restored", at, by: "analyst" },
    updatedAt: at,
  };
}

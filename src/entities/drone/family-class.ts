import { sourceCount, type SupportPost } from "./alias-support";
import { consensus } from "./consensus";
import { parseDesignation } from "./designation";
import { reapplyCheck, withdrawal, carriedHistory } from "./reapply";
import { storedEdges } from "./system-hierarchy";
import type { IndependenceContext } from "./verification-sources";
import type { Drone, FamilyClassAuto } from "./types";

/**
 * Whether an entry is a family (an umbrella over its variants: Geran, Lancet), decided without an
 * analyst (docs/self-healing-identity-plan.md, section 6). Pure: the reports are read by the
 * caller (shared/infra/identity/family-promotion.server.ts), which passes what they show.
 *
 * All three must hold, and the class is withdrawn when one stops holding:
 * - at least two entries are verified variants of it;
 * - it has few figures of its own (a platform with variants, Mavic 3 or Patriot, has many);
 * - independent sources use its name generically ("Lancets", "Shahed-type drones").
 *
 * A name with a numbered designation is never a family: "Mavic 3" is a build standard, whatever
 * its variants. An analyst's word on the class (`classReview`) is final.
 */

export const FAMILY_MIN_CHILDREN = 2;
/** Specs with a well-sourced figure (two or more sources) a family may still hold. */
export const FAMILY_MAX_OWN_SPECS = 3;
export const FAMILY_MIN_GENERIC_SOURCES = 2;
export const FAMILY_AUTO_CATEGORY = "family:auto";

/** What the reports show about a name being used for a whole family. */
export interface GenericUse {
  sources: number;
  quotes: { postId: string; passage: string }[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}]|-\\d)";

/**
 * The ways a report uses a name for the whole family: a plural ("Lancets", "Шахеды"), a type or
 * family word ("Shahed-type", "the Geran family", "variants of the Lancet"), or a plural class
 * noun ("Lancet drones"). A numbered form ("Lancet-3") never matches.
 */
function genericPatterns(name: string): RegExp[] {
  const n = escape(name.trim());
  const cyrillic = /\p{Script=Cyrillic}/u.test(name);
  const words = [
    `${B}${n}(?:s|es|'s)${E}`,
    `${B}${n}[- ](?:type|class|family|series|variants|derivatives|types)${E}`,
    `${B}(?:family|series|variants|versions|types|modifications) of (?:the )?${n}${E}`,
    `${B}${n} (?:drones|uavs|systems|munitions|missiles|interceptors|lasers)${E}`,
  ];
  if (cyrillic)
    words.push(
      `${B}${n}(?:ы|и|ів|ов|ами|ах)${E}`,
      `${B}(?:типа|семейства|сімейства|родини|серии|серії) ${n}${E}`,
    );
  return words.map((w) => new RegExp(w, "iu"));
}

/** The posts that use one of `names` generically, counted per independent source. */
export function genericUse(
  names: readonly string[],
  posts: readonly SupportPost[],
  ctx?: IndependenceContext,
): GenericUse {
  const patterns = names.filter((n) => n.trim().length >= 3).flatMap(genericPatterns);
  const using: SupportPost[] = [];
  const quotes: GenericUse["quotes"] = [];
  for (const p of posts) {
    for (const re of patterns) {
      const m = re.exec(p.text);
      if (!m) continue;
      using.push(p);
      if (quotes.length < 5) {
        const from = Math.max(0, m.index - 80);
        quotes.push({ postId: p.id, passage: p.text.slice(from, m.index + m[0].length + 80) });
      }
      break;
    }
  }
  return { sources: sourceCount(using, ctx), quotes };
}

/** The entries that are verified variants of `drone` (a stored edge to it, typed or legacy). */
export function familyChildren(drone: Drone, view: readonly Drone[]): Drone[] {
  const ids = new Set([drone.id, ...(drone.viewOf ?? [])]);
  return view.filter(
    (d) => !ids.has(d.id) && storedEdges(d).some((e) => e.kind === "variant_of" && ids.has(e.to)),
  );
}

/** Specs with a well-sourced figure: what a platform has and an umbrella mostly does not. */
export function ownSpecCount(drone: Drone): number {
  return drone.specs.filter((s) => consensus(s).sources >= 2).length;
}

/** A family class the system set that is still in force. */
export const familyAutoInForce = (d: Drone): boolean =>
  d.systemClass === "family" && !!d.classAuto && !d.classAuto.revokedAt && !d.classReview;

export interface FamilyGate {
  pass: boolean;
  reasons: string[];
  blocks: string[];
  children: string[];
  ownSpecs: number;
}

/**
 * The decision for one entry, without the reports when `generic` is undefined (then it says only
 * whether the reports are worth reading). `view` is the catalogue as readers see it.
 */
export function familyClassGate(
  drone: Drone,
  view: readonly Drone[],
  generic: GenericUse | undefined,
  now: number = Date.now(),
): FamilyGate {
  const blocks: string[] = [];
  const reasons: string[] = [];
  const children = familyChildren(drone, view);
  const ownSpecs = ownSpecCount(drone);
  if (drone.mergedInto) blocks.push("merged into another entry");
  if (drone.classReview) blocks.push("an analyst has set the class");
  if (drone.systemClass && !familyAutoInForce(drone))
    blocks.push(`already classed as ${drone.systemClass}`);
  const parsed = parseDesignation(drone.name);
  if (parsed.model || parsed.block)
    blocks.push("a name with a numbered designation is a build standard, not an umbrella");
  if (children.length < FAMILY_MIN_CHILDREN)
    blocks.push(`${children.length}/${FAMILY_MIN_CHILDREN} verified variants`);
  else reasons.push(`${children.map((c) => c.name).join(", ")} are verified variants of it`);
  if (ownSpecs > FAMILY_MAX_OWN_SPECS)
    blocks.push(`${ownSpecs} well-sourced figures of its own (at most ${FAMILY_MAX_OWN_SPECS})`);
  if (generic) {
    if (generic.sources < FAMILY_MIN_GENERIC_SOURCES)
      blocks.push(
        `${generic.sources}/${FAMILY_MIN_GENERIC_SOURCES} independent sources use the name generically`,
      );
    else reasons.push(`${generic.sources} independent sources use the name generically`);
    const past = drone.classAuto;
    if (past?.revokedAt) {
      const again = reapplyCheck(past, {
        evidence: generic.sources,
        stoodOn: past.sources,
        at: now,
      });
      if (!again.ok) blocks.push(`an earlier family class was ${again.reason}`);
    }
  }
  return {
    pass: !!generic && blocks.length === 0,
    reasons,
    blocks,
    children: children.map((c) => c.id),
    ownSpecs,
  };
}

/** The entry classed a family by the system, with what it rested on. */
export function withFamilyClass(
  drone: Drone,
  gate: FamilyGate,
  generic: GenericUse,
  at: string,
): Drone {
  const auto: FamilyClassAuto = {
    at,
    children: gate.children,
    ownSpecs: gate.ownSpecs,
    sources: generic.sources,
    quotes: generic.quotes,
    checkedAt: at,
    ...carriedHistory(drone.classAuto, generic.sources),
  };
  return { ...drone, systemClass: "family", classAuto: auto };
}

/**
 * Take back a family class the system set: the class goes, the marker stays with `revokedAt`.
 * Undefined when there is nothing of the system's to take back.
 */
export function withdrawFamilyClass(
  drone: Drone,
  reason: string,
  at: string,
  evidenceNow?: number,
): Drone | undefined {
  if (!familyAutoInForce(drone)) return undefined;
  const auto = drone.classAuto!;
  const { systemClass: _class, ...rest } = drone;
  void _class;
  return {
    ...rest,
    classAuto: {
      ...auto,
      ...withdrawal(auto, auto.sources, at, evidenceNow),
      revokedReason: reason.slice(0, 300),
    },
  };
}

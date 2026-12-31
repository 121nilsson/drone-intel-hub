import { suspectVoice } from "@/entities/dispatch/injection-scan";
import { untrusted, UNTRUSTED_RULE } from "@/entities/dispatch/untrusted-text";
import { AUDIT_BUDGET, errorRateUpperBound } from "./audit";
import { cleanReading } from "./claim-reading";
import { ANALYST_SOURCE, claimCounts, claimGrade, kindHolds } from "./claim-review";
import { extractorModels, foldQuote, textHash } from "./entailment";
import { HEADLINE_MEASURES } from "./headline-count";
import { modelFamily } from "./identity-jury";
import { attributeSemantic } from "./spec-engine";
import type { ClaimFigureKind, Drone, FigureKind, SpecAttribute, SpecClaim } from "./types";

/**
 * What a confirmed headline figure is said of: what the system can do, one occasion, or a plan.
 *
 * The second reader (entailment.ts) is asked whether the post states the figure. For "hit a target
 * more than 80 km away" it does, and the figure is still not the system's range. The wording rules
 * (statement-check.ts) hold what they have words for: of 523 confirmed headline figures read on
 * 2026-12-31, from posts no rule was written from, 33 told of one occasion or a plan, and the rules
 * had held 8 others in the same posts. So a reader is asked this question by itself. What it finds to be an
 * occasion or a plan is held as unconfirmed: shown, and counted while nothing in the attribute is
 * confirmed. It confirms nothing.
 *
 * A model family may hold once it has shown, on figures read apart from the catalogue
 * (figure-kind-cases.json), that it seldom takes a property for something else. Pure.
 */

/** Changing the instruction or the excerpt asks every figure and every case again. */
export const FIGURE_KIND_VERSION = "figure-kind-1";

const INSTRUCTION = `You read one figure in a source text and say what kind of statement the source makes with it. The figure is stored as something the system is or can do. You decide whether the source says that, or tells of something that happened once, or of something wanted for later.

Judge only from the source text. Not whether the figure is true.

Kinds:
- property: what the system is or can do, as the source states it. A specification, a maximum, "can", "up to", "with a range of", "designed to", "capable of", "has a", a maker's or an official's claim, a design figure of a new system that is described as having it, and a test that the source says confirmed what the system can do. Also when the same sentence tells of an event but gives the figure as a trait ("a drone with a range of 900 km struck the depot").
- event: how far, how fast, how long, how high or how much it was on one occasion. One flight, one strike, one delivery, one test, one demonstration, a record, how far away a target that was hit stood, what was carried that day. The source does not say with this figure what the system can do.
- plan: what is wanted, required, asked for, being developed towards, or promised for a later version. The system does not have it today.
- unclear: the text does not let a careful reader decide.

When a sentence gives an event and also says the figure is the system's maximum or its normal ability, answer property. When in doubt between property and another kind, answer property.

For event and plan, span is the exact passage, copied character for character from the source text, that shows the occasion or the plan. It holds the figure or stands beside it. For property and unclear, span is "".

Return JSON only: {"kind":"property|event|plan|unclear","span":"..."}`;

/** One figure as the reader is asked about it. */
export interface FigureQuestion {
  system: string;
  attribute: string;
  value: string;
  /** The words the figure was taken from. */
  quote: string;
  /** The part of the post around them (`excerptAround`). */
  text: string;
}

const line = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

export function figureKindPrompt(q: FigureQuestion): { system: string; prompt: string } {
  return {
    system: `${INSTRUCTION}\n\n${UNTRUSTED_RULE}`,
    prompt: [
      `Figure: ${line(q.attribute, 120)} = ${line(q.value, 200)}`,
      `System: ${line(q.system, 120)}`,
      `Taken from the words:\n${untrusted(line(q.quote, 400), "quote")}`,
      `Source text:\n${untrusted(q.text, "post")}`,
    ].join("\n\n"),
  };
}

const HEAD = 160;
const BEFORE = 600;
const AFTER = 350;

/**
 * The start of the post, which says what it is about, and what stands around the quote. Undefined
 * when neither the quote nor its figure is in the post: there is nothing to judge it by.
 */
export function excerptAround(post: string, quote: string, value: string): string | undefined {
  const text = post.replace(/\s+/g, " ").trim();
  const words = quote.replace(/\s+/g, " ").trim();
  let at = words ? text.indexOf(words) : -1;
  if (at < 0) {
    const digits = /\d[\d.,]*/.exec(value)?.[0];
    at = digits ? text.indexOf(digits) : -1;
  }
  if (at < 0) return undefined;
  const from = Math.max(HEAD, at - BEFORE);
  return (
    text.slice(0, HEAD) +
    (from > HEAD ? " [...] " : "") +
    text.slice(from, at + Math.min(words.length, 1_000) + AFTER)
  );
}

const KINDS: readonly FigureKind[] = ["property", "event", "plan", "unclear"];

/** The answer, `unclear` when it is none of the kinds or its passage is not in the text. */
export function readKindReply(reply: unknown, text: string): { kind: FigureKind; span?: string } {
  const r = (reply ?? {}) as { kind?: unknown; span?: unknown };
  const kind = KINDS.find((k) => k === r.kind) ?? "unclear";
  if (kind === "property" || kind === "unclear") return { kind };
  const span = typeof r.span === "string" ? r.span.trim().slice(0, 600) : "";
  return span.length >= 3 && foldQuote(text).includes(foldQuote(span))
    ? { kind, span }
    : { kind: "unclear" };
}

/** The figure as it would stand without this reading. */
const unheld = ({ figureKind: _reading, ...rest }: SpecClaim): SpecClaim => rest;

/**
 * Whether the figure is one the reader is asked about: a machine's, on a headline measure, from a
 * post, confirmed but for a hold of this loop, and by a model on record, so that the reader is
 * known to be another.
 */
export function asksKind(
  spec: SpecAttribute,
  c: SpecClaim,
): c is SpecClaim & { id: string; sourceId: string } {
  return (
    !!c.id &&
    !!c.sourceId &&
    /\d/.test(String(c.value)) &&
    HEADLINE_MEASURES.has(attributeSemantic(spec)) &&
    !c.review &&
    c.source !== ANALYST_SOURCE &&
    c.extractionEngine !== "analyst" &&
    c.extractionEngine !== "reference" &&
    (c.extractionEngine === "heuristic" || extractorModels(c).length > 0) &&
    claimCounts(c) &&
    claimGrade(unheld(c)) === "confirmed" &&
    // A post that talks to a model may be asking for the answer it gets.
    !suspectVoice(c)
  );
}

/** The question a stored figure is asked as; undefined when the post no longer holds it. */
export function figureQuestion(
  drone: Drone,
  spec: SpecAttribute,
  c: SpecClaim,
  post: string,
): FigureQuestion | undefined {
  const quote = c.evidence?.trim() || c.raw?.trim() || "";
  const text = excerptAround(post, quote, String(c.value));
  return text === undefined
    ? undefined
    : { system: drone.name, attribute: spec.label, value: cleanReading(spec, c), quote, text };
}

/** Whether the figure has no reading of it as it stands. */
export const needsKind = (c: SpecClaim, claimFingerprint: string): boolean =>
  c.figureKind?.version !== FIGURE_KIND_VERSION ||
  c.figureKind.claimFingerprint !== claimFingerprint;

/** A figure whose kind is known, read apart from the catalogue and by neither reader. */
export interface KindCase extends FigureQuestion {
  kind: "property" | "event" | "plan";
}

export const kindCaseId = (c: KindCase): string =>
  `kind:${textHash([c.system, c.attribute, c.value, c.kind, c.quote, c.text].join("|"))}`;

export const kindControlId = (c: KindCase, model: string): string =>
  `${kindCaseId(c)}@${modelFamily(model)}`;

/**
 * An answer as the controls table holds it: "contradicted" is "not a property", which is a false
 * hold on a property and the right answer on an occasion or a plan.
 */
export const VERDICT_OF = {
  property: "supported",
  event: "contradicted",
  plan: "contradicted",
  unclear: "uncertain",
} as const satisfies Record<FigureKind, string>;

export interface KindStanding {
  family: string;
  /** Properties it was asked about, whatever it answered. */
  asked: number;
  /** Those it gave an answer on, and those it took for something else. */
  properties: number;
  falseHolds: number;
  /** One-sided 95 % upper bound on the share of properties it would hold. */
  bound: number;
  /** Occasions and plans it was asked about, and those it saw. */
  others: number;
  caught: number;
  status: "earned" | "over" | "too_few";
}

/**
 * The share of the known properties a family is asked before its record says anything: judged on the
 * way there, it could earn the hold on the first easy ones. Not all, since one a provider always
 * refuses would keep it out for good.
 */
const RECORD_COMPLETE = 0.95;

export function kindStandings(
  rows: readonly { claimId: string; verdict: string; model: string | null }[],
  cases: readonly KindCase[],
): KindStanding[] {
  const kinds = new Map(cases.map((c) => [kindCaseId(c), c.kind]));
  const known = cases.filter((c) => c.kind === "property").length;
  const byFamily = new Map<string, { property: string[]; other: string[] }>();
  for (const r of rows) {
    const kind = kinds.get(r.claimId.slice(0, r.claimId.lastIndexOf("@")));
    if (!kind || !r.model) continue;
    const family = modelFamily(r.model);
    const mine = byFamily.get(family) ?? { property: [], other: [] };
    (kind === "property" ? mine.property : mine.other).push(r.verdict);
    byFamily.set(family, mine);
  }
  return [...byFamily]
    .map(([family, { property, other }]): KindStanding => {
      const falseHolds = property.filter((v) => v === "contradicted").length;
      const properties = property.filter((v) => v === "supported").length + falseHolds;
      const bound = errorRateUpperBound(properties, falseHolds);
      return {
        family,
        asked: property.length,
        properties,
        falseHolds,
        bound,
        others: other.length,
        caught: other.filter((v) => v === "contradicted").length,
        status:
          property.length < known * RECORD_COMPLETE
            ? "too_few"
            : bound <= AUDIT_BUDGET
              ? "earned"
              : "over",
      };
    })
    .sort((a, b) => a.bound - b.bound || b.caught - a.caught || a.family.localeCompare(b.family));
}

export interface KindChange {
  action: "held" | "released";
  droneId: string;
  droneName: string;
  specKey: string;
  claimId: string;
  source: string;
  value: string;
  kind: FigureKind;
  span?: string;
  family: string;
  /** Why it was released. */
  why?: string;
}

const mayHold = (k: ClaimFigureKind | undefined): k is ClaimFigureKind =>
  !!k && (k.kind === "event" || k.kind === "plan") && !!k.span && !k.releasedAt;

/** Found to be an occasion or a plan by today's question, and not held: what a run may hold. */
export const waitsForKindHold = (spec: SpecAttribute, c: SpecClaim): boolean =>
  mayHold(c.figureKind) &&
  c.figureKind.version === FIGURE_KIND_VERSION &&
  !c.figureKind.heldAt &&
  asksKind(spec, c);

const READ_AS: Record<FigureKind, string> = {
  property: "what the system can do",
  event: "one occasion",
  plan: "a plan",
  unclear: "nothing clear",
};

/**
 * Every claim with an id, once. A merge leaves the claims on the entry it takes in, and shows them on
 * the one it keeps, which may hold a copy: that copy speaks for both, and an edit by id reaches both.
 */
export function claimsOnce(
  drones: readonly Drone[],
): { drone: Drone; spec: SpecAttribute; claim: SpecClaim & { id: string } }[] {
  const seen = new Set<string>();
  return [...drones.filter((d) => !d.mergedInto), ...drones.filter((d) => d.mergedInto)].flatMap(
    (drone) =>
      drone.specs.flatMap((spec) =>
        spec.claims.flatMap((claim) => {
          if (!claim.id || seen.has(claim.id)) return [];
          seen.add(claim.id);
          return [{ drone, spec, claim: claim as SpecClaim & { id: string } }];
        }),
      ),
  );
}

/** What one run does: every hold whose reason is gone is released, then up to `cap` new ones. */
export function planKindHolds(
  drones: readonly Drone[],
  standings: readonly KindStanding[],
  opts: {
    enabled: boolean;
    cap: number;
    /** Claims whose reading is of an earlier claim or report text: not held on it. */
    stale?: ReadonlySet<string>;
  },
): { changes: KindChange[]; capped: number } {
  const status = new Map(standings.map((s) => [s.family, s.status]));
  const released: KindChange[] = [];
  const due: { change: KindChange; at: string }[] = [];
  for (const { drone, spec, claim: c } of claimsOnce(drones)) {
    const k = c.figureKind;
    if (!k || !c.id) continue;
    const family = modelFamily(k.model);
    const change = (action: KindChange["action"], why?: string): KindChange => ({
      action,
      droneId: drone.id,
      droneName: drone.name,
      specKey: spec.key,
      claimId: c.id!,
      source: c.source,
      value: c.raw ?? String(c.value),
      kind: k.kind,
      ...(k.span ? { span: k.span } : {}),
      family,
      ...(why ? { why } : {}),
    });
    if (k.heldAt && !k.releasedAt) {
      if (!kindHolds(c))
        released.push(
          change(
            "released",
            c.review
              ? "an analyst has ruled on the value"
              : `read again, the report says ${READ_AS[k.kind]} with it`,
          ),
        );
      else if (!opts.enabled) released.push(change("released", "the switch is off"));
      else if (status.get(family) === "over")
        released.push(
          change(
            "released",
            "the reader's record on the known figures does not keep to the budget",
          ),
        );
    } else if (
      opts.enabled &&
      status.get(family) === "earned" &&
      !opts.stale?.has(c.id) &&
      waitsForKindHold(spec, c)
    )
      due.push({ change: change("held"), at: k.at });
  }
  due.sort((a, b) => a.at.localeCompare(b.at) || a.change.claimId.localeCompare(b.change.claimId));
  const taken = due.slice(0, Math.max(0, opts.cap));
  return {
    changes: [...released, ...taken.map((d) => d.change)],
    capped: due.length - taken.length,
  };
}

/** The entry with `edit` made to its claims; the same object when it changed none. */
export function editKinds(
  drone: Drone,
  edit: (c: SpecClaim, spec: SpecAttribute) => SpecClaim,
): Drone {
  let changed = false;
  const specs = drone.specs.map((s) => {
    const claims = s.claims.map((c) => edit(c, s));
    if (claims.every((c, i) => c === s.claims[i])) return s;
    changed = true;
    return { ...s, claims };
  });
  return changed ? { ...drone, specs } : drone;
}

/**
 * A new reading on the claim. What the owner took back stays so while the claim is the same. The mark
 * of a hold stays: one the new reading no longer bears out ends at once (`kindHolds`), and the
 * run's plan releases it with a ledger row.
 */
export function withKind(c: SpecClaim, reading: ClaimFigureKind): SpecClaim {
  const old = c.figureKind;
  const same = old?.claimFingerprint === reading.claimFingerprint;
  return {
    ...c,
    figureKind: {
      ...reading,
      ...(same && old.releasedAt ? { releasedAt: old.releasedAt } : {}),
      ...(old?.heldAt && !old.releasedAt ? { heldAt: old.heldAt } : {}),
    },
  };
}

/** The claim with a planned change on it; left alone when it is no longer the claim that was planned for. */
export function withChange(
  spec: SpecAttribute,
  c: SpecClaim,
  change: KindChange | undefined,
  at: string,
): SpecClaim {
  const k = c.figureKind;
  if (!change || !k || k.kind !== change.kind) return c;
  if (change.action === "held")
    return waitsForKindHold(spec, c) ? { ...c, figureKind: { ...k, heldAt: at } } : c;
  if (!k.heldAt) return c;
  const { heldAt: _held, ...rest } = k;
  return { ...c, figureKind: rest };
}

/** The owner's way back: the figure is not held again as it stands. */
export const ownerReleases = (c: SpecClaim, at: string): SpecClaim =>
  kindHolds(c) ? { ...c, figureKind: { ...c.figureKind!, releasedAt: at } } : c;

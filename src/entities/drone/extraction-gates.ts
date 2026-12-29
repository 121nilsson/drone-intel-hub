import type {
  DetectedSystem,
  ExtractedSpec,
  Extraction,
  SystemExtraction,
} from "@/entities/drone/types";
import { linkQuotes, unquoted } from "./link-citations";
import { addReplyItems } from "./reply-items";
import { canonicalUnitForSemantic, semanticKeyFor } from "@/entities/normalization/semantic";
import { normalizeQuantity, rebaseQuantity } from "@/entities/normalization/units";

export interface ExtractionGate {
  needed: boolean;
  reasons: string[];
}

export function needsFastAI(e: Extraction, threshold: number): ExtractionGate {
  const reasons: string[] = [];
  if (!e.name && !e.systems?.length) reasons.push("unknown-system");
  if (!e.matchId && e.systems?.some((s) => !s.matchId)) reasons.push("novel-or-unresolved-system");
  if (e.confidence < threshold) reasons.push("low-heuristic-confidence");
  if (!e.specs.length && !e.components?.length && !e.sensors?.length && !e.payloads?.length)
    reasons.push("no-structured-facts");
  if ((e.systems?.length ?? 0) > 1) reasons.push("multi-system-attribution");
  return { needed: reasons.length > 0, reasons };
}

export function needsDeepAI(e: Extraction, threshold: number): ExtractionGate {
  // An AI pass read the report and found no named system (and no catalog match survived it).
  // Its confidence is 0 by design, which would otherwise escalate every generic "drones attacked
  // overnight" post to the deep tier with nothing to attribute.
  if (e.metadata?.engine !== "heuristic" && !e.name && !e.systems?.length)
    return { needed: false, reasons: [] };
  const reasons: string[] = [];
  if (e.confidence < threshold) reasons.push("low-combined-confidence");
  if ((e.systems?.length ?? 0) > 1) {
    const slices = e.systemExtractions ?? [];
    if (slices.length !== e.systems?.length || slices.some((s) => !s.specs.length))
      reasons.push("unresolved-multi-system-attribution");
  }
  // A catalogued system with a parent is a plain variant. One that is its own parent is not.
  if (e.systems?.some((s) => s.matchId && s.variantOf === s.matchId))
    reasons.push("conflicting-identity");
  return { needed: reasons.length > 0, reasons };
}

const specKey = (s: ExtractedSpec) =>
  `${s.semantic ?? s.key}|${String(s.value).toLowerCase()}|${s.unit ?? ""}`;
/** The AI models behind an extraction; a heuristic one has none. */
const modelsOf = (e: Extraction): string[] =>
  e.metadata?.models ?? (e.metadata?.model ? [e.metadata.model] : []);

/**
 * Looser identity for "did the AI restate this?": models rename keys ("max_range" for range) and
 * rewrite units ("120 km" as 120000 m), so compare semantic key + canonical quantity.
 */
export function restateKey(s: ExtractedSpec): string {
  const semantic = semanticKeyFor(s.key, s.label);
  const text = typeof s.value === "string" ? s.value : `${s.value} ${s.unit ?? ""}`;
  let q = normalizeQuantity(text, { semantic });
  const target = canonicalUnitForSemantic(semantic);
  if (q && target) q = rebaseQuantity(q, target);
  const v = q?.canonicalValue;
  return v !== undefined
    ? `${semantic}|${Number(v.toPrecision(6))}|${q?.canonicalUnit ?? ""}`
    : `${semantic}|${String(s.value).trim().toLowerCase()}|${(s.unit ?? "").toLowerCase()}`;
}

/**
 * Union of both sides' specs. When `judged` (the refinement is an AI, shown the heuristic's part of
 * `a` as deterministic observations and told to drop what the text does not support), each claim also
 * records the verdict in `provenance` - the only place that verdict survives, since the union
 * itself never removes a deterministic fact.
 */
function mergeSpecs(a: ExtractedSpec[], b: ExtractedSpec[], judged = false): ExtractedSpec[] {
  const restated = new Map(judged ? b.map((s) => [restateKey(s), s.producer] as const) : []);
  const out = judged
    ? a.map((s): ExtractedSpec => {
        const heuristicSaw = s.provenance !== "ai";
        const aiSaw =
          s.provenance === "ai" || s.provenance === "both" || restated.has(restateKey(s));
        const producer = s.producer ?? restated.get(restateKey(s));
        return {
          ...s,
          ...(producer ? { producer } : {}),
          provenance: heuristicSaw ? (aiSaw ? "both" : "heuristic") : "ai",
        };
      })
    : [...a];
  const seen = new Set(a.map(specKey));
  for (const spec of b) {
    const key = specKey(spec);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(judged ? { ...spec, provenance: "ai" } : spec);
    }
  }
  return out;
}

/**
 * "Lancet 3", "Lancet-3" and "LANCET-3" are one name. Tier 2 reads blind of tier 1 (pipeline-run),
 * so its spelling of a system tier 1 found is no veto on it, and the two slices are one system.
 */
const nameKey = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
/** A system's own name and the aliases its reader gave it, as name keys. */
export const keysOf = (s: { name: string; aliases?: readonly string[] }) =>
  [s.name, ...(s.aliases ?? [])].map(nameKey).filter(Boolean);

function mergeSystems(
  a: SystemExtraction[],
  b: SystemExtraction[],
  judged = false,
): SystemExtraction[] {
  const out = a.map((s) => ({ ...s, specs: [...s.specs] }));
  for (const incoming of b) {
    const incomingKeys = new Set(keysOf(incoming));
    const hit = out.find(
      (s) =>
        (s.matchId && s.matchId === incoming.matchId) || keysOf(s).some((k) => incomingKeys.has(k)),
    );
    if (!hit) {
      out.push(incoming);
      continue;
    }
    const before = { ...hit };
    delete hit.manufacturerEvidence;
    delete hit.variantOfEvidence;
    Object.assign(hit, {
      ...unquoted(incoming),
      specs: mergeSpecs(hit.specs, incoming.specs, judged),
      rfBands: [...new Set([...hit.rfBands, ...incoming.rfBands])],
      aliases: [...new Set([...(hit.aliases ?? []), ...(incoming.aliases ?? [])])],
      operators: [...new Set([...(hit.operators ?? []), ...(incoming.operators ?? [])])],
      guidance: [...new Set([...(hit.guidance ?? []), ...(incoming.guidance ?? [])])],
      components: [...(hit.components ?? []), ...(incoming.components ?? [])],
      payloads: [...(hit.payloads ?? []), ...(incoming.payloads ?? [])],
      sensors: [...(hit.sensors ?? []), ...(incoming.sensors ?? [])],
      ...(hit.events?.length || incoming.events?.length
        ? { events: [...(hit.events ?? []), ...(incoming.events ?? [])] }
        : {}),
      confidence: Math.max(hit.confidence, incoming.confidence),
    });
    Object.assign(hit, linkQuotes(hit, [incoming, before]));
  }
  return out;
}

/**
 * An AI reading whose primary system has no slice of its own, with one made from its top level.
 *
 * The prompt asks for the primary system's figures in both places, and a model sometimes gives
 * them only at the top. When the post is then split by system, only slices are read, so those
 * figures were lost. Only what no other slice states is taken: a model that also lists another
 * system's figure at the top must not file it under the primary, and withoutContested takes back
 * what the other reading files elsewhere. The slice carries the reading's own identity and
 * confidence and meets the same evidence brake, thresholds and verifier as any other. It carries no
 * aliases: they would confirm the heuristic's "Saronic Corsair" as a system beside "Corsair", and a
 * generic one ("ASV") would join two systems. A primary that does have a slice is left as the model
 * filed it.
 */
function withPrimarySlice(e: Extraction): Extraction {
  if (e.metadata?.engine !== "ai" || !e.name || !e.specs.length) return e;
  const slices = e.systemExtractions ?? [];
  const own = new Set(keysOf({ name: e.name, aliases: e.aliases }));
  if (
    slices.some((s) => (e.matchId && s.matchId === e.matchId) || keysOf(s).some((k) => own.has(k)))
  )
    return e;
  const elsewhere = new Set(slices.flatMap((s) => s.specs.map(restateKey)));
  const specs = e.specs.filter((s) => !elsewhere.has(restateKey(s)));
  if (!specs.length) return e;
  /** The top level's items that no other system's slice holds too. */
  const unstated = <T>(top: T[] = [], of: (s: SystemExtraction) => T[] | undefined): T[] => {
    const held = new Set(slices.flatMap((s) => (of(s) ?? []).map((x) => JSON.stringify(x))));
    return top.filter((x) => !held.has(JSON.stringify(x)));
  };
  const listed = e.systems?.find((s) => nameKey(s.name) === nameKey(e.name!));
  const primary: SystemExtraction = {
    name: e.name,
    topLevel: true,
    ...(e.matchId ? { matchId: e.matchId } : {}),
    ...(listed?.variantOf ? { variantOf: listed.variantOf } : {}),
    ...(listed?.variantOfEvidence ? { variantOfEvidence: listed.variantOfEvidence } : {}),
    ...(e.domain ? { domain: e.domain } : {}),
    ...(e.origin ? { origin: e.origin } : {}),
    ...(e.manufacturer ? { manufacturer: e.manufacturer } : {}),
    ...(e.manufacturerEvidence ? { manufacturerEvidence: e.manufacturerEvidence } : {}),
    operators: e.operators,
    ...(e.propulsion ? { propulsion: e.propulsion } : {}),
    ...(e.installation ? { installation: e.installation } : {}),
    specs,
    // With this slice the post may be split where it was not before, and then only slices are read.
    rfBands: unstated(e.rfBands, (s) => s.rfBands),
    guidance: unstated(e.guidance, (s) => s.guidance),
    components: unstated(e.components, (s) => s.components),
    payloads: unstated(e.payloads, (s) => s.payloads),
    sensors: unstated(e.sensors, (s) => s.sensors),
    ...(e.events?.length ? { events: e.events } : {}),
    confidence: e.confidence,
  };
  return { ...e, systemExtractions: [primary, ...slices] };
}

/**
 * Whether a model gave every operator at the top of a reading. A combined one stored before
 * 2026-12-29 also holds the local reader's guess there, and carries no mark (operator-audit.ts).
 */
export const operatorsAreModels = (e: Extraction): boolean =>
  e.metadata?.engine === "ai" || !!e.metadata?.operatorsByModel;

/** Whether a model stands behind a figure, in a reading that may hold the heuristic's as well. */
const readByModel = (s: ExtractedSpec) =>
  !!s.producer || s.provenance === "ai" || s.provenance === "both";

/**
 * A reading's slices, where one made from the top level gives up the figures the other reading
 * files under another system: the top level says only that the post states them, a slice says whose
 * they are. The heuristic's attribution is a guess and takes nothing, and what it filed here itself
 * stays, as in every union.
 */
function withoutContested(e: Extraction, other: Extraction): SystemExtraction[] {
  const slices = e.systemExtractions ?? [];
  return slices.map((s) => {
    if (!s.topLevel) return s;
    const own = new Set(keysOf(s));
    const contested = new Set(
      (other.systemExtractions ?? [])
        .filter(
          (o) =>
            !o.topLevel &&
            !(s.matchId && o.matchId === s.matchId) &&
            !keysOf(o).some((k) => own.has(k)),
        )
        .flatMap((o) => o.specs)
        .filter((x) => other.metadata?.engine === "ai" || readByModel(x))
        .map(restateKey),
    );
    const deterministic = (x: ExtractedSpec) =>
      x.provenance === "heuristic" || x.provenance === "both";
    return {
      ...s,
      specs: s.specs.filter((x) => deterministic(x) || !contested.has(restateKey(x))),
    };
  });
}

/**
 * AI refines deterministic output. Deterministic FACTS (specs, RF bands, payloads...) are never
 * silently removed, but IDENTITY is the AI's call: the heuristic proposes every capitalised term
 * near a drone keyword ("National", "Ukrinform"), so an unconfirmed heuristic system is dropped
 * unless it is a catalog match - a name the catalog already knows is not noise.
 */
export function combineExtractions(first: Extraction, second: Extraction): Extraction {
  const base = withPrimarySlice(first);
  const refinement = withPrimarySlice(second);
  const aiJudged = refinement.metadata?.engine === "ai";
  const models = [...new Set([...modelsOf(base), ...modelsOf(refinement)])];
  const operators = [...new Set([...base.operators, ...refinement.operators])];
  const byModel = [base, refinement].filter(operatorsAreModels).flatMap((e) => e.operators);
  const replyItems = addReplyItems([base.metadata?.replyItems, refinement.metadata?.replyItems]);
  const confirmed = new Set(
    [...(refinement.systems ?? []), ...(refinement.systemExtractions ?? [])].flatMap(keysOf),
  );
  const kept = (s: { name: string; matchId?: string; aliases?: readonly string[] }) =>
    !aiJudged || !!s.matchId || keysOf(s).some((k) => confirmed.has(k));
  const baseSystems = (base.systems ?? []).filter(kept);
  const systemExtractions = mergeSystems(
    withoutContested(base, refinement).filter(kept),
    withoutContested(refinement, base),
    aiJudged,
  );
  /**
   * What the AI says of a system in its slices and in `systems`. One it matched to another entry is
   * a namesake. Two names may be matched to one entry ("Zorka-9", "Zorka-9 Sever"): the entries of
   * this name speak for it, where there are any.
   */
  const refined = (s: DetectedSystem | SystemExtraction) => {
    const named = (x: { name: string }) => nameKey(x.name) === nameKey(s.name);
    const same = [...(refinement.systemExtractions ?? []), ...(refinement.systems ?? [])].filter(
      (x) => (s.matchId && x.matchId ? s.matchId === x.matchId : named(x)),
    );
    return same.some(named) ? same.filter(named) : same;
  };
  /**
   * With the parent the AI states: identity is its call, and the rules match names without knowing
   * one is a variant of another. Slices and `systems` both get it: an older reading's parent left
   * in one of them would be read as this one's. The entry itself is no parent.
   */
  const withParent = <T extends DetectedSystem | SystemExtraction>(s: T): T => {
    const said = aiJudged ? refined(s) : [];
    const variantOf = said.find(
      (x) => x.variantOf && x.variantOf !== s.matchId && x.variantOf !== x.matchId,
    )?.variantOf;
    if (!variantOf) return s;
    const { variantOfEvidence: _old, ...rest } = s;
    void _old;
    const { variantOfEvidence } = linkQuotes({ variantOf }, [...said, s]);
    return { ...rest, variantOf, ...(variantOfEvidence ? { variantOfEvidence } : {}) } as T;
  };
  /** With the entry the AI matched. Never for a slice: its figures are filed by that id. */
  const withMatch = (s: DetectedSystem): DetectedSystem => {
    if (s.matchId || !s.variantOf || !aiJudged) return s;
    const matchId = refined(s).find((x) => x.matchId && x.matchId !== s.variantOf)?.matchId;
    return matchId ? { ...s, matchId } : s;
  };
  const systems = [
    ...baseSystems,
    ...(refinement.systems ?? []).filter(
      (x) =>
        !baseSystems.some(
          (s) => (s.matchId && s.matchId === x.matchId) || nameKey(s.name) === nameKey(x.name),
        ),
    ),
  ].map((s) => withMatch(withParent(s)));
  // With no name from the AI, the base name stands only if it is itself a catalog match.
  const { name: baseName, ...baseRest } = unquoted(base);
  const manufacturer = refinement.manufacturer ?? base.manufacturer;
  const name = refinement.name ?? (!aiJudged || base.matchId ? baseName : undefined);
  // The AI's confidence is the verdict on identity, so the heuristic cannot inflate it - except
  // when the AI found nothing and only catalog matches remain to vouch for the post.
  const confidence =
    aiJudged && (confirmed.size > 0 || !systems.length)
      ? refinement.confidence
      : Math.max(base.confidence, refinement.confidence);
  return {
    ...baseRest,
    ...unquoted(refinement),
    ...(name ? { name } : {}),
    ...(manufacturer ? linkQuotes({ manufacturer }, [refinement, base]) : {}),
    aliases: [...new Set([...base.aliases, ...refinement.aliases])],
    operators,
    specs: mergeSpecs(base.specs, refinement.specs, aiJudged),
    rfBands: [...new Set([...base.rfBands, ...refinement.rfBands])],
    systems,
    systemExtractions: systemExtractions.map(withParent),
    components: [...(base.components ?? []), ...(refinement.components ?? [])],
    payloads: [...(base.payloads ?? []), ...(refinement.payloads ?? [])],
    sensors: [...(base.sensors ?? []), ...(refinement.sensors ?? [])],
    guidance: [...new Set([...(base.guidance ?? []), ...(refinement.guidance ?? [])])],
    confidence,
    rationale: [base.rationale, refinement.rationale].filter(Boolean).join(" · "),
    metadata: {
      schemaVersion: Math.max(
        base.metadata?.schemaVersion ?? 1,
        refinement.metadata?.schemaVersion ?? 1,
      ),
      engine: "combined",
      ...(refinement.metadata?.model ? { model: refinement.metadata.model } : {}),
      // Both sides' models: the figures kept from `base` were read by its model, not the
      // refinement's, and a second reader must be neither.
      ...(models.length ? { models } : {}),
      ...(refinement.metadata?.promptVersion
        ? { promptVersion: refinement.metadata.promptVersion }
        : {}),
      ...(refinement.metadata?.promptHash ? { promptHash: refinement.metadata.promptHash } : {}),
      escalationReasons: [
        ...(base.metadata?.escalationReasons ?? []),
        ...(refinement.metadata?.escalationReasons ?? []),
      ],
      // Both passes read the same text, so they were given the same hints; either stamp is it.
      ...(refinement.metadata?.hints
        ? { hints: refinement.metadata.hints }
        : base.metadata?.hints
          ? { hints: base.metadata.hints }
          : {}),
      ...(replyItems ? { replyItems } : {}),
      ...(operators.length && operators.every((o) => byModel.includes(o))
        ? { operatorsByModel: true as const }
        : {}),
      analyzedAt: new Date().toISOString(),
    },
  };
}

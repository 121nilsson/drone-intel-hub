import type {
  ExtractedEvent,
  ExtractedSpec,
  Extraction,
  PayloadObservation,
  SensorObservation,
  SupplyComponent,
} from "@/entities/drone/types";
import { fold } from "@/entities/drone/verification-evidence";
import type { IntelExtractor, RequoteItem, RequoteReply } from "@/shared/contracts/ai";

/** Most figures one repair call asks for. The rest are dropped without a repair attempt. */
export const REQUOTE_MAX_ITEMS = 12;

export interface EvidenceBrakeResult {
  /** Specs removed because their quote is not in the post and no repair kept them. */
  dropped: number;
  /** Specs whose quote a repair call replaced with an exact passage from the post. */
  requoted: number;
}

/**
 * Autonomy brake: a model-produced figure is only actionable if its evidence actually appears in
 * the original post. Uses the verifier's `fold`, so both checks agree on what "in the post" means.
 *
 * A failing AI figure gets one repair attempt per post (see `requote`); a heuristic-only figure
 * is only counted. Identity fields are untouched. Mutates `extraction` in place, as the pipeline
 * always has, so the spec lists it keeps are the ones the caller sees.
 */
export async function applyEvidenceBrake(
  raw: string,
  extraction: Extraction,
  engine: string | undefined,
  requoter: IntelExtractor | undefined,
): Promise<EvidenceBrakeResult> {
  const folded = fold(raw);
  const groups: ExtractedSpec[][] = [
    ...(extraction.specs ? [extraction.specs] : []),
    ...(extraction.systemExtractions ?? []).map((s) => s.specs),
  ];
  // A figure can sit in both the primary list and a system list, as one object or as two equal
  // copies (the model returns the primary's figures at the top level too): each figure is judged,
  // counted and repaired once, by what it says.
  const failing = new Map<string, ExtractedSpec>();
  for (const group of groups)
    for (const spec of group)
      if (!holdsIn(folded, spec) && !failing.has(figureKey(spec)))
        failing.set(figureKey(spec), spec);
  if (failing.size === 0) return { dropped: 0, requoted: 0 };

  const aiExtraction = engine === "ai" || engine === "combined";
  const askable = [...failing.values()].filter((spec) => aiExtraction && producedByAi(spec));
  /** The accepted repaired quote per figure. */
  const repairs = new Map<string, string>();
  if (requoter && askable.length > 0) {
    const batch = askable.slice(0, REQUOTE_MAX_ITEMS);
    const items: RequoteItem[] = batch.map((spec, i) => ({
      ref: String(i + 1),
      label: spec.label,
      value: `${spec.value}${spec.unit ? ` ${spec.unit}` : ""}`,
      quote: String(spec.evidence ?? spec.raw ?? spec.value),
    }));
    const replies = await requestQuotes(requoter, raw, items);
    const byRef = new Map(replies.map((r) => [r.ref, r.quote]));
    batch.forEach((spec, i) => {
      const quote = byRef.get(String(i + 1));
      if (quote && quoteAccepted(folded, quote, spec)) repairs.set(figureKey(spec), quote);
    });
  }

  const keep = (group: ExtractedSpec[]): ExtractedSpec[] =>
    group.flatMap((spec) => {
      const key = figureKey(spec);
      if (!failing.has(key)) return [spec];
      const repaired = repairs.get(key);
      // Each copy keeps its own fields (its producer, its provenance) and takes the repaired quote.
      return repaired ? [{ ...spec, evidence: repaired }] : [];
    });
  if (extraction.specs) extraction.specs = keep(extraction.specs);
  if (extraction.systemExtractions)
    extraction.systemExtractions = extraction.systemExtractions.map((s) => ({
      ...s,
      specs: keep(s.specs),
    }));
  return { dropped: failing.size - repairs.size, requoted: repairs.size };
}

/**
 * The same brake for reported events: an event whose quote is not in the post is dropped (it is
 * required, so there is no event without one, and no repair call: a place or date a quote does not
 * hold is not worth a second guess). Run on the whole extraction, before it is split by system, so
 * every system's events are judged against the post. Mutates in place, like the spec brake.
 */
export function brakeEvents(raw: string, extraction: Extraction): number {
  const folded = fold(raw);
  let dropped = 0;
  const keep = (events: ExtractedEvent[] | undefined) =>
    (events ?? []).filter((e) => {
      const ok = !!e.evidence?.trim() && folded.includes(fold(e.evidence));
      if (!ok) dropped++;
      return ok;
    });
  if (extraction.events) extraction.events = keep(extraction.events);
  if (extraction.systemExtractions)
    extraction.systemExtractions = extraction.systemExtractions.map((s) =>
      s.events ? { ...s, events: keep(s.events) } : s,
    );
  return dropped;
}

/**
 * The same brake for the observation arrays (components, payloads, sensors), on the whole
 * extraction and every system slice. One whose quote is not in the post is dropped. A payload or
 * sensor with no quote passes, as a figure does; a part must have one, since nothing else checks a
 * part later and a stored one does not say whether a model or a rule read it. No repair call: the
 * repair asks for a figure's value, and these are named parts, not figures. Mutates in place.
 */
export function brakeObservations(raw: string, extraction: Extraction): number {
  const folded = fold(raw);
  let dropped = 0;
  const keep = <T extends { evidence?: string }>(
    list: T[] | undefined,
    quoteOwed = false,
  ): T[] | undefined =>
    list?.filter((o) => {
      const ok = o.evidence?.trim() ? folded.includes(fold(o.evidence)) : !quoteOwed;
      if (!ok) dropped++;
      return ok;
    });
  const brake = <
    E extends {
      components?: SupplyComponent[];
      payloads?: PayloadObservation[];
      sensors?: SensorObservation[];
    },
  >(
    e: E,
  ): E => ({
    ...e,
    ...(e.components ? { components: keep(e.components, true) } : {}),
    ...(e.payloads ? { payloads: keep(e.payloads) } : {}),
    ...(e.sensors ? { sensors: keep(e.sensors) } : {}),
  });
  if (extraction.components) extraction.components = keep(extraction.components, true)!;
  if (extraction.payloads) extraction.payloads = keep(extraction.payloads)!;
  if (extraction.sensors) extraction.sensors = keep(extraction.sensors)!;
  if (extraction.systemExtractions)
    extraction.systemExtractions = extraction.systemExtractions.map(brake);
  return dropped;
}

/**
 * The same brake for the passages behind a maker and a parent (link-citations.ts), on one reader's
 * answer before it is joined with another's, so that a misquote does not displace a quote. The link
 * itself stays without one: it then shows the model's reason, marked as that. `text` is the post's
 * own, without what was read in its images.
 */
export function brakeLinkQuotes(text: string, extraction: Extraction): Extraction {
  const folded = fold(text);
  const stands = (quote: string | undefined) => !!quote?.trim() && folded.includes(fold(quote));
  const held = <T extends { manufacturerEvidence?: string; variantOfEvidence?: string }>(
    e: T,
  ): T => {
    const next = { ...e };
    if (!stands(e.manufacturerEvidence)) delete next.manufacturerEvidence;
    if (!stands(e.variantOfEvidence)) delete next.variantOfEvidence;
    return next;
  };
  return {
    ...held(extraction),
    ...(extraction.systems ? { systems: extraction.systems.map(held) } : {}),
    ...(extraction.systemExtractions
      ? { systemExtractions: extraction.systemExtractions.map(held) }
      : {}),
  };
}

/** What a figure says, so two equal copies of it are one figure to judge and repair. */
const figureKey = (s: ExtractedSpec) =>
  JSON.stringify([s.key, s.label, String(s.value), s.unit ?? "", s.evidence ?? s.raw ?? ""]);

/**
 * A spec with no proof passes; otherwise its quote must occur in the post. A text value is its
 * own proof: the brake runs before normalization, which used to set `raw` to it, so a text figure
 * with no quote was checked by its wording and still is.
 */
function holdsIn(folded: string, spec: ExtractedSpec): boolean {
  const proof =
    spec.evidence ?? spec.raw ?? (typeof spec.value === "string" ? spec.value : undefined);
  if (!proof) return true;
  return folded.includes(fold(String(proof)));
}

/** Heuristic-only figures are never sent to a model. Absent provenance on an AI pass counts as AI. */
function producedByAi(spec: ExtractedSpec): boolean {
  return spec.provenance === undefined || spec.provenance === "ai" || spec.provenance === "both";
}

/**
 * A repaired quote is kept only if it is non-empty, occurs in the post, and, when the figure has
 * digits, carries every digit run of the figure. Spaces and thousands commas are ignored on both
 * sides, so "2 000", "2,000" and "2000" agree; the runs are compared whole, so "25" does not
 * stand in for "2.5".
 */
function quoteAccepted(folded: string, quote: string, spec: ExtractedSpec): boolean {
  const q = fold(quote);
  if (!q || !folded.includes(q)) return false;
  const value = String(spec.value);
  if (!/\d/.test(value)) return true;
  const quoteRuns = new Set(squash(quote).match(/\d+/g) ?? []);
  return (squash(value).match(/\d+/g) ?? []).every((run) => quoteRuns.has(run));
}

const squash = (s: string) => fold(s).replace(/[\s,]/g, "");

/** A repair that fails for any reason is no repair: the figure is then dropped as before. */
async function requestQuotes(
  requoter: IntelExtractor,
  raw: string,
  items: RequoteItem[],
): Promise<{ ref: string; quote: string | null }[]> {
  if (!requoter.requote) return [];
  try {
    const replies: RequoteReply[] = await requoter.requote(raw, items);
    if (!Array.isArray(replies)) return [];
    return replies.flatMap((r) =>
      r && typeof r.ref === "string"
        ? [{ ref: r.ref, quote: typeof r.quote === "string" ? r.quote.trim() : null }]
        : [],
    );
  } catch {
    return [];
  }
}

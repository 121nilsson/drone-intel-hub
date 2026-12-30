import { isNearDuplicate } from "@/entities/dispatch/simhash";
import type { OriginResolver } from "@/entities/dispatch/attribution";
import { sharePhoto, withinPhotoWindow } from "@/entities/media/phash";
import { outletKey } from "@/entities/source/outlet-record";
import { claimCounts, correctedPoint } from "./claim-review";
import { rawPoint } from "./consensus";
import { withoutReport } from "./starting-data";
import type { SpecAttribute, SpecClaim } from "./types";

/** The outlet behind a source string, so two feeds or reposts of one outlet count once. */
const outletOf = (source: string) => outletKey(source) || source.trim().toLowerCase();

/** One claim that speaks for the figure: the outlet it came from and its post's content hash. */
export interface Voice {
  outlet: string;
  contentHash: string | undefined;
  /**
   * The outlets the post says it takes its content from (entities/dispatch/attribution.ts), as
   * outlet keys. A voice that relays another outlet, or two that relay one origin, are one witness.
   */
  origins?: readonly string[] | undefined;
  /** Perceptual hashes of the post's evidence images; with `publishedAt`, a shared photo joins. */
  photos?: readonly string[] | undefined;
  /** When the post was published. A voice without a date never joins another on a photo. */
  publishedAt?: string | undefined;
  /**
   * The post carries instruction-like text no analyst has cleared. Counted everywhere else, but an
   * identity gate never takes it as a witness.
   */
  suspect?: boolean | undefined;
}

/**
 * What the counting may know beyond the voices themselves. Every part is optional and without a
 * context the counting is exactly what it was before it existed: same outlet, near-identical text.
 */
export interface IndependenceContext {
  /** Read origins from a post's text where the post does not carry them (support posts). */
  resolver?: OriginResolver | undefined;
  /** Outlet key to echo network id (entities/source/echo-network.ts): one network is one voice. */
  networks?: ReadonlyMap<string, string> | undefined;
  /**
   * Outlet keys on probation (a source the discovery loop added and has not confirmed). In an
   * identity gate such a voice is never one of the witnesses a decision needs; it still counts in
   * consensus and is still shown.
   */
  probation?: ReadonlySet<string> | undefined;
  /**
   * Outlet keys known only through posts the gap-collection loop fetched (gap-collected.ts): treated
   * like probation. A witness never; a blocker still.
   */
  gapOnly?: ReadonlySet<string> | undefined;
  /** Filled by the counting: the posts an identity gate refused as witnesses, for the run's note. */
  tally?: { suspectPosts: Set<string>; gapPosts: Set<string> } | undefined;
  /** Outlet key to a name for it, for explaining a group. */
  names?: ReadonlyMap<string, string> | undefined;
}

const voiceOf = (claim: SpecClaim): Voice => ({
  outlet: outletOf(claim.source),
  contentHash: claim.lineage?.contentHash,
  origins: claim.lineage?.origins,
  photos: claim.lineage?.photos,
  publishedAt: claim.publishedAt,
});

/** Why two voices are one, or undefined when they are two. */
type Why =
  | { kind: "outlet" }
  | { kind: "text" }
  | { kind: "photo" }
  | { kind: "origin"; origin: string; both: boolean }
  | { kind: "network"; network: string };

function whyOne(a: Voice, b: Voice, ctx: IndependenceContext | undefined): Why | undefined {
  if (a.outlet === b.outlet) return { kind: "outlet" };
  if (isNearDuplicate(a.contentHash ?? "", b.contentHash ?? "")) return { kind: "text" };
  // A fresh photo reposted within days is one report; a file photo months apart is not.
  if (sharePhoto(a.photos, b.photos) && withinPhotoWindow(a.publishedAt, b.publishedAt))
    return { kind: "photo" };
  // One of them relays the other's outlet, or both relay a third.
  if (b.origins?.includes(a.outlet)) return { kind: "origin", origin: a.outlet, both: false };
  if (a.origins?.includes(b.outlet)) return { kind: "origin", origin: b.outlet, both: false };
  const shared = a.origins?.find((o) => b.origins?.includes(o));
  if (shared) return { kind: "origin", origin: shared, both: true };
  const na = ctx?.networks?.get(a.outlet);
  if (na !== undefined && na === ctx?.networks?.get(b.outlet))
    return { kind: "network", network: na };
  return undefined;
}

/**
 * Groups voices that are one source. Two voices are one source when they name the same outlet, or
 * when both carry a content hash and the hashes are near-duplicates: an outlet that republished
 * another's wire text is not a second witness. A voice without a hash is grouped by outlet only,
 * which is what counted before hashes existed.
 *
 * Two more ways to be one, which need information the first two do not: a voice's `origins` (it
 * relays the other's outlet, or both relay the same one), and an echo network from the context
 * (two outlets that habitually carry each other's text). A voice without origins, and no context,
 * is grouped exactly as before.
 *
 * Union-find, so the grouping is transitive: A~B and B~C put A, B and C in one group even when A
 * and C are not near-duplicates themselves. Groups come back in first-seen order, as indexes.
 */
export function groupVoices(voices: readonly Voice[], ctx?: IndependenceContext): number[][] {
  return linkVoices(voices, ctx).groups;
}

function linkVoices(voices: readonly Voice[], ctx: IndependenceContext | undefined) {
  const parent = voices.map((_, i) => i);
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r]!;
    return r;
  };
  const reasons: { i: number; why: Why }[] = [];
  for (let i = 0; i < voices.length; i++) {
    for (let j = i + 1; j < voices.length; j++) {
      const why = whyOne(voices[i]!, voices[j]!, ctx);
      if (!why) continue;
      parent[root(i)] = root(j);
      reasons.push({ i, why });
    }
  }
  const groups = new Map<number, number[]>();
  voices.forEach((_, i) => {
    const r = root(i);
    const group = groups.get(r);
    if (group) group.push(i);
    else groups.set(r, [i]);
  });
  return { groups: [...groups.values()], reasons, root };
}

/**
 * How many witnesses these voices make. `role` "witness" is what an identity gate needs two of: a
 * group counts only when one of its voices is not on probation. "blocker" counts every group, so a
 * source on probation that contradicts a decision still stops it.
 */
export function independentVoices(
  voices: readonly Voice[],
  ctx?: IndependenceContext,
  role: "witness" | "blocker" = "witness",
): number {
  const groups = groupVoices(voices, ctx);
  if (role !== "witness") return groups.length;
  const barred = (v: Voice) =>
    !!v.suspect || !!ctx?.probation?.has(v.outlet) || !!ctx?.gapOnly?.has(v.outlet);
  if (!voices.some(barred)) return groups.length;
  return groups.filter((g) => g.some((i) => !barred(voices[i]!))).length;
}

/** One group of voices that count once, and why its members are one. */
export interface VoiceGroup {
  members: number[];
  /** "same outlet", "same text", "both relay X", "relays X", "echo network", deduplicated. */
  why: string[];
}

/**
 * The groups with the reasons their members are one, for the reader to check the count. An outlet
 * without a name goes by its key, or by `unnamed`: a key read from a post's wording may be no name
 * at all.
 */
export function explainVoiceGroups(
  voices: readonly Voice[],
  ctx?: IndependenceContext,
  unnamed?: string,
): VoiceGroup[] {
  const { groups, reasons, root } = linkVoices(voices, ctx);
  const name = (key: string) => ctx?.names?.get(key) ?? unnamed ?? key;
  const text = (w: Why) =>
    w.kind === "outlet"
      ? "same outlet"
      : w.kind === "text"
        ? "same text"
        : w.kind === "photo"
          ? "same photo"
          : w.kind === "origin"
            ? w.both
              ? `both relay ${name(w.origin)}`
              : `relays ${name(w.origin)}`
            : "echo network";
  return groups.map((members) => {
    const r = root(members[0]!);
    const why = new Set<string>();
    for (const e of reasons) if (root(e.i) === r) why.add(text(e.why));
    return { members, why: [...why] };
  });
}

/**
 * The claims of one attribute, grouped into observations: claims from one outlet, and claims whose
 * posts are near-duplicates, are one observation each. Unlike independentSourceCount this looks at
 * every claim whatever figure it states, so a dispute can see two sources that disagree. Each
 * group keeps the claims' own order. Starting data is nobody's observation and is left out.
 */
export function clusterObservations(
  stored: readonly SpecClaim[],
  ctx?: IndependenceContext,
): SpecClaim[][] {
  const claims = stored.filter((c) => !withoutReport(c));
  return groupVoices(observationVoices(claims), ctx).map((group) => group.map((i) => claims[i]!));
}

// A claim whose source names no outlet is not the same source as every other nameless claim:
// an unknown identity is its own, unless the post's content hash shows it is a repost.
const observationVoices = (claims: readonly SpecClaim[]): Voice[] =>
  claims.map((c, i) => {
    const v = voiceOf(c);
    return v.outlet ? v : { ...v, outlet: `\u0000unknown:${i}` };
  });

/** The report a claim was read from. One that came from no post goes by its source and date. */
export const reportOf = (c: SpecClaim) => c.sourceId ?? `${c.source}\u0000${c.date}`;

/**
 * Why the reports of one counted source (consensus.ts) are one, "" when there is nothing to join. The
 * claims of one report are one by themselves, so that is never given as the reason for two.
 */
export function whyOneSource(
  claims: readonly SpecClaim[],
  names?: IndependenceContext["names"],
): string {
  const reports = [...new Map(claims.map((c) => [reportOf(c), c])).values()];
  return explainVoiceGroups(observationVoices(reports), { names }, "another outlet")
    .flatMap((g) => g.why)
    .join("; ");
}

/**
 * The claims that speak for the same figure as `claim`, with their voices, `claim` first. Starting
 * data has no voice, its own included: only reports that give its figure do.
 */
export function figureVoices(
  spec: SpecAttribute,
  claim: SpecClaim,
): { voices: Voice[]; claims: SpecClaim[] } {
  const mine = correctedPoint(claim) ?? rawPoint(spec, claim);
  const own = outletOf(claim.source);
  const claims: SpecClaim[] = withoutReport(claim) ? [] : [claim];
  const voices: Voice[] = claims.map((c) => ({ ...voiceOf(c), outlet: own }));
  for (const other of spec.claims) {
    if (other === claim || withoutReport(other)) continue;
    const outlet = outletOf(other.source);
    if (outlet === own) continue;
    if (!claimCounts(other)) continue;
    const theirs = correctedPoint(other) ?? rawPoint(spec, other);
    const voice: Voice = { ...voiceOf(other), outlet };
    if (mine && theirs) {
      if (mine.unit && theirs.unit && mine.unit !== theirs.unit) continue;
      const scale = Math.max(Math.abs(mine.value), Math.abs(theirs.value), 1e-9);
      if (Math.abs(mine.value - theirs.value) / scale <= 0.05) {
        voices.push(voice);
        claims.push(other);
      }
      continue;
    }
    const a = String(claim.value).trim().toLowerCase();
    if (a && a === String(other.value).trim().toLowerCase()) {
      voices.push(voice);
      claims.push(other);
    }
  }
  return { voices, claims };
}

/**
 * Distinct sources that state the same figure for this attribute. Keyed by outlet, not by source
 * string, so "Ukrinform (War)" and "Ukrinform (Economy)" are one voice; and a repost of one text
 * by two outlets is one voice too, when both claims carry a near-duplicate content hash. Weighting
 * by an outlet's track record belongs to the cross-source check (plan §4.3 step 6), which has the
 * archive.
 */
export function independentSourceCount(
  spec: SpecAttribute,
  claim: SpecClaim,
  ctx?: IndependenceContext,
): number {
  return groupVoices(figureVoices(spec, claim).voices, ctx).length;
}

/**
 * The attribute with the source count its stored verdicts carry taken again, for when what counts
 * as a source changed under them. The verdicts themselves stand: no check reads the count.
 */
export function recountSources(spec: SpecAttribute): SpecAttribute {
  return {
    ...spec,
    claims: spec.claims.map((c) =>
      c.verification
        ? {
            ...c,
            verification: {
              ...c.verification,
              independentSources: independentSourceCount(spec, c),
            },
          }
        : c,
    ),
  };
}

/** The sources behind a figure, grouped as they are counted, each group with why it counts once. */
export function explainFigureSources(
  spec: SpecAttribute,
  claim: SpecClaim,
  ctx?: IndependenceContext,
): { claims: SpecClaim[]; why: string[] }[] {
  const { voices, claims } = figureVoices(spec, claim);
  return explainVoiceGroups(voices, ctx).map((g) => ({
    claims: g.members.map((i) => claims[i]!),
    why: g.why,
  }));
}

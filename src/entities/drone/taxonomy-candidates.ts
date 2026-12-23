import { detectProtocols } from "@/entities/normalization/rf";
import {
  effectiveInstallationId,
  effectivePropulsionId,
  resolveTerm,
  SEEDED_TERMS,
  termAppears,
  termId,
  termRanges,
  type StoredTaxonomyTerm,
  type TaxonomyCandidate,
} from "@/entities/normalization/taxonomy";
import type { SupportPost } from "./alias-support";
import {
  setAsideReason,
  taxonomyGate,
  TAXONOMY_MIN_SHARE,
  TAXONOMY_RECHECK_MS,
  TAXONOMY_SINGLE_SOURCE_MS,
  withoutLoopAliases,
  type TermUse,
} from "./taxonomy-healing";
import { rawSentencesOf, sentencesOf } from "./verification-evidence";
import type { Drone } from "./types";

/**
 * What the Taxonomy page says about a term and about a string the lexicon does not know: how many
 * systems it touches, one sentence that uses it, and what the taxonomy loop still lacks. Pure; the
 * loop's own rules are in taxonomy-healing.ts and are read here, never restated.
 */

/** Systems filed under each term (by termId), counted the way the catalogue's filters count them. */
export function systemsPerTerm(drones: readonly Drone[]): Map<string, number> {
  const out = new Map<string, number>();
  const add = (taxonomy: string, id: string | undefined) => {
    if (id) out.set(termId(taxonomy, id), (out.get(termId(taxonomy, id)) ?? 0) + 1);
  };
  for (const d of drones) {
    add("propulsion", effectivePropulsionId(d));
    add("installation", effectiveInstallationId(d));
    const links = d.rf.flatMap((r) =>
      r.protocols?.length ? r.protocols : detectProtocols(`${r.band} ${r.notes ?? ""}`),
    );
    for (const p of new Set(links)) add("protocol", p);
  }
  return out;
}

/** The catalogue text a candidate of this taxonomy was read from; null when no field holds it. */
const fieldOf = (d: Drone, taxonomy: string): string | undefined =>
  taxonomy === "propulsion"
    ? d.propulsion
    : taxonomy === "installation"
      ? d.installation
      : undefined;

export interface CandidateReach {
  /** Systems whose own text uses the string. */
  systems: { id: string; name: string }[];
  /** Of those, the ones no term is known for: what filing the string would settle. */
  unfiled: number;
}

/** For each candidate (by id), the systems it touches. Each distinct text is matched once. */
export function candidateReach(
  candidates: readonly TaxonomyCandidate[],
  drones: readonly Drone[],
): Map<string, CandidateReach> {
  const byText = new Map<string, Map<string, Drone[]>>();
  for (const taxonomy of new Set(candidates.map((c) => c.taxonomy))) {
    const texts = new Map<string, Drone[]>();
    for (const d of drones) {
      const text = fieldOf(d, taxonomy)?.trim();
      if (text) texts.set(text, [...(texts.get(text) ?? []), d]);
    }
    byText.set(taxonomy, texts);
  }
  const filed = (d: Drone, taxonomy: string) =>
    taxonomy === "propulsion" ? effectivePropulsionId(d) : effectiveInstallationId(d);
  return new Map(
    candidates.map((c) => {
      const hit = [...(byText.get(c.taxonomy) ?? [])]
        .filter(([text]) => termAppears(text, c.rawTerm))
        .flatMap(([, list]) => list);
      return [
        c.id,
        {
          systems: hit.map(({ id, name }) => ({ id, name })),
          unfiled: hit.filter((d) => !filed(d, c.taxonomy)).length,
        },
      ];
    }),
  );
}

/** Most systems touched first, then the most reports, then by name so the order never jumps. */
export function byReach(reach: ReadonlyMap<string, CandidateReach>) {
  const n = (c: TaxonomyCandidate) => reach.get(c.id)?.systems.length ?? 0;
  return (a: TaxonomyCandidate, b: TaxonomyCandidate) =>
    n(b) - n(a) || b.occurrences - a.occurrences || a.rawTerm.localeCompare(b.rawTerm);
}

export interface TermQuote {
  passage: string;
  postId: string;
}

const MAX_QUOTE = 240;

/**
 * One sentence that uses the string, as the post writes it: the one the loop counted if there is
 * one, else the first of the newest post. A long one is cut around the string, never before it.
 */
export function termQuote(
  raw: string,
  posts: readonly SupportPost[],
  use?: TermUse,
): TermQuote | undefined {
  const counted = use?.quotes[0]?.postId;
  const ordered = counted
    ? [...posts.filter((p) => p.id === counted), ...posts.filter((p) => p.id !== counted)]
    : posts;
  for (const p of ordered) {
    const written = rawSentencesOf(p.text);
    // The loop matches on the folded sentence; the page shows the one it was folded from.
    const at = sentencesOf(p.text).findIndex((s) => termRanges(s, raw).length > 0);
    const sentence = written[at]?.trim();
    if (!sentence) continue;
    if (sentence.length <= MAX_QUOTE) return { passage: sentence, postId: p.id };
    const start = Math.max(0, (termRanges(sentence, raw)[0]?.[0] ?? 0) - MAX_QUOTE / 2);
    const cut = sentence.slice(start, start + MAX_QUOTE).trim();
    const tail = start + MAX_QUOTE < sentence.length ? "…" : "";
    return { passage: `${start > 0 ? "…" : ""}${cut}${tail}`, postId: p.id };
  }
  return undefined;
}

/** What the reports say about one candidate, read as the loop reads them. */
export interface TermEvidence {
  use: TermUse;
  quote?: TermQuote & { outlet: string; url?: string };
}

export interface LoopState {
  /** The loop that maps a string onto a term is on. */
  healing: boolean;
  /** The loop that sets aside what cannot resolve is on. */
  drain: boolean;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** What the taxonomy loop lacks to settle an open candidate, and what happens if nothing comes. */
export function candidateWaits(
  c: TaxonomyCandidate,
  use: TermUse | undefined,
  terms: readonly StoredTaxonomyTerm[],
  loops: LoopState,
  now: number,
): string[] {
  const label = (id: string) =>
    terms.find((t) => t.taxonomy === c.taxonomy && t.canonicalId === id)?.label ?? id;
  // As the loop settles: a name the loop added itself files no other string.
  const known = resolveTerm(c.rawTerm, c.taxonomy, withoutLoopAliases(terms)).canonicalId;
  if (known && c.vetoed?.includes(known))
    return [
      `The lexicon files it as ${label(known)}, but an analyst took it away from ${label(known)}, so the system never settles it there.`,
    ];
  if (known)
    return [
      loops.drain
        ? `The lexicon files it as ${label(known)} by now; the next run settles it.`
        : `The lexicon files it as ${label(known)} by now; the loop that settles it is off.`,
    ];

  const out: string[] = [];
  const builtIn = resolveTerm(c.rawTerm, c.taxonomy, SEEDED_TERMS).canonicalId;
  if (builtIn)
    out.push(
      `The built-in lexicon reads it as ${label(builtIn)}, and the catalogue shows it so. A name or term filed here says otherwise, so the loop reads it as neither.`,
    );
  const leaves = loops.drain ? setAsideReason(c, now) : undefined;
  if (c.taxonomy !== "propulsion")
    out.push("The system maps propulsion only. This stays open, and nothing waits for it.");
  else if (!loops.healing) out.push("The loop that maps terms is off, so nothing reads for it.");
  else if (leaves !== "not_stated" && leaves !== "generic") {
    const gate = taxonomyGate(c, use);
    if (!use)
      out.push("Two independent sources that name the same drive next to it, and none another.");
    else if (gate.pass && gate.target)
      out.push(`Nothing: the reports settle on ${label(gate.target)}, and a coming run maps it.`);
    else out.push(missing(c, use, label));
    if (c.checkedAt)
      out.push(
        `Read ${c.checkedAt.slice(0, 10)}; read again ${day(Date.parse(c.checkedAt) + TAXONOMY_RECHECK_MS)}, or when a new report uses it.`,
      );
  }
  if (leaves === "single_source")
    out.push("Only one outlet has used it in 30 days: the next run sets it aside.");
  else if (leaves) out.push("It names no drive of its own: the next run sets it aside.");
  else if (loops.drain && c.occurrences < 2 && Number.isFinite(Date.parse(c.firstSeen)))
    out.push(
      `Set aside ${day(Date.parse(c.firstSeen) + TAXONOMY_SINGLE_SOURCE_MS)} unless a second report uses it.`,
    );
  return out;
}

/** The gate's block in the reader's words, with what the sources say now. */
function missing(c: TaxonomyCandidate, use: TermUse, label: (id: string) => string): string {
  const ranked = Object.entries(use.sources)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  if (!top)
    return "Two independent sources that name a drive next to it. No source that counts does yet.";
  const said = `${top[1]} independent source${top[1] === 1 ? "" : "s"} name${top[1] === 1 ? "s" : ""} ${label(top[0])} next to it`;
  if (top[1] < 2) return `${said}; one more is needed.`;
  const rivals = Object.entries(use.blockers).filter(([id, n]) => id !== top[0] && n > 0);
  if (rivals.length)
    return `${said}, but others name ${rivals.map(([id, n]) => `${label(id)} (${n})`).join(", ")}. It maps only when no source names another.`;
  if (c.vetoed?.includes(top[0]))
    return `${said}, but an analyst took it away from ${label(top[0])}, so it is never mapped there.`;
  if (use.share < TAXONOMY_MIN_SHARE)
    return `${said}, but only ${Math.round(use.share * 100)} % of its use in the ${use.posts} newest posts, each outlet counted once, stands next to a known drive. It maps from ${TAXONOMY_MIN_SHARE * 100} %.`;
  return `${said}.`;
}

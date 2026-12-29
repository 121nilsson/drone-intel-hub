import { catalogNames } from "./catalog-names";
import { mentionsName } from "./name-key";
import { storedEdges } from "./system-hierarchy";
import { fold, rawSentencesOf } from "./verification-evidence";
import {
  organizationKey,
  type Drone,
  type Extraction,
  type LinkCitation,
  type OrganizationLink,
  type RelationCitation,
  type RelationKind,
  type SystemExtraction,
} from "./types";

/**
 * What the posts say behind a link: a system and the organisation that builds it, a variant and its
 * family, two counterparts. One citation per post, with the post's own words (`quote`) or, where the
 * model gave none that stands in the post, its reason (`reasoning`). The older
 * `OrganizationLink.evidence` holds a model's reason and is never read as a quote. Pure.
 */

/** Posts one link keeps. Beyond these only a post with a quote takes the place of one without. */
export const MAX_CITATIONS = 6;
/** Fewer for counterparts: a post that names ten systems makes ten of them. */
const MAX_COUNTERPART_CITATIONS = 2;
/** Longest sentence kept as the quote behind two counterparts; a longer one is a list or a table. */
const MAX_PASSAGE_CHARS = 400;
const MAX_REASONING_CHARS = 600;

/** What a post says of one link; undefined without a post, since it could never be taken back. */
export function citation(from: {
  sourceId?: string | undefined;
  source?: string | undefined;
  quote?: string | undefined;
  reasoning?: string | undefined;
  at: string;
}): LinkCitation | undefined {
  if (!from.sourceId) return undefined;
  const quote = from.quote?.trim();
  const reasoning = from.reasoning?.trim().slice(0, MAX_REASONING_CHARS);
  return {
    sourceId: from.sourceId,
    ...(from.source ? { source: from.source } : {}),
    ...(quote ? { quote } : reasoning ? { reasoning } : {}),
    at: from.at,
  };
}

/** `held` with one more post's citation: one per post, a quote before a reason. */
export function addCitation<T extends LinkCitation>(
  held: readonly T[],
  incoming: T,
  max = MAX_CITATIONS,
): T[] {
  const same = held.findIndex((c) => c.sourceId === incoming.sourceId);
  if (same < 0 && held.length < max) return [...held, incoming];
  const weaker = same >= 0 ? same : held.findIndex((c) => !c.quote);
  if (!incoming.quote || weaker < 0 || held[weaker]!.quote) return [...held];
  return held.map((c, i) => (i === weaker ? incoming : c));
}

const citationsWith = (link: OrganizationLink, more: readonly LinkCitation[]): OrganizationLink => {
  const citations = more.reduce((held, c) => addCitation(held, c), link.citations ?? []);
  return citations.length ? { ...link, citations } : link;
};

/** One row per organisation and role, the first one's, with the posts of them all. */
export function uniteOrganizationLinks(links: readonly OrganizationLink[]): OrganizationLink[] {
  const out = new Map<string, OrganizationLink>();
  for (const link of links) {
    const key = `${link.organizationId}|${link.role}`;
    const first = out.get(key);
    out.set(key, first ? citationsWith(first, link.citations ?? []) : link);
  }
  return [...out.values()];
}

const pairOf = (c: Pick<RelationCitation, "targetSystemId" | "kind">) =>
  `${c.targetSystemId}|${c.kind}`;

/** Citations of several relations put together, each relation within its own limit. */
export function uniteRelationCitations(all: readonly RelationCitation[]): RelationCitation[] {
  const out = new Map<string, RelationCitation[]>();
  for (const c of all) {
    const max = c.kind === "counterpart_to" ? MAX_COUNTERPART_CITATIONS : MAX_CITATIONS;
    out.set(pairOf(c), addCitation(out.get(pairOf(c)) ?? [], c, max));
  }
  return [...out.values()].flat();
}

/**
 * The entry with a post's word for relations it holds. One it does not hold (turned down, returned
 * by the system, refused for making a loop) gets none. The entry itself when nothing is new.
 * `canon` gives the entry an id answers to: a link may still point at one merged away since.
 */
export function withRelationCitations(
  d: Drone,
  incoming: readonly RelationCitation[],
  canon: (id: string) => string = (id) => id,
): Drone {
  const edges = storedEdges(d);
  const before = d.relationCitations ?? [];
  const held = incoming.flatMap((c) => {
    const edge = edges.find((e) => e.kind === c.kind && canon(e.to) === canon(c.targetSystemId));
    return edge ? [{ ...c, targetSystemId: edge.to }] : [];
  });
  const after = uniteRelationCitations([...before, ...held]);
  if (after.length === before.length && after.every((c) => before.includes(c))) return d;
  return { ...d, relationCitations: after };
}

/**
 * The posts behind a relation `from` states about `to`. Counterparts are symmetric and a post is
 * filed on the entry it was read for, so both sides are read.
 */
export function relationCitationsOf(from: Drone, to: Drone, kind: RelationKind): LinkCitation[] {
  const on = (d: Drone, other: string) =>
    (d.relationCitations ?? []).filter((c) => c.targetSystemId === other && c.kind === kind);
  const both = [...on(from, to.id), ...(kind === "counterpart_to" ? on(to, from.id) : [])];
  return both.reduce<LinkCitation[]>((held, c) => addCitation(held, c, both.length), []);
}

type Mine = (c: LinkCitation) => boolean;

/**
 * A citation without what a reading of its post said. A quote a rule found in the post is no
 * reading's: it stays, and the loop that found it takes it back (maker-quotes.server.ts).
 */
export function withoutReading(c: LinkCitation): LinkCitation | undefined {
  if (!c.auto) return undefined;
  if (!c.reasoning) return c;
  const { reasoning: _said, ...found } = c;
  void _said;
  return found;
}

/**
 * The entry without what a reading of one post says behind its links. The links stay, as they do
 * without it.
 */
export function withoutCitations(d: Drone, mine: Mine): Drone {
  const cited = d.organizationLinks?.some((l) =>
    l.citations?.some((c) => mine(c) && withoutReading(c) !== c),
  );
  const related = d.relationCitations?.some(mine);
  if (!cited && !related) return d;
  const next = { ...d };
  if (cited)
    next.organizationLinks = d.organizationLinks!.map(({ citations, ...link }) => {
      const left = (citations ?? []).flatMap((c) => (mine(c) ? (withoutReading(c) ?? []) : [c]));
      return left.length ? { ...link, citations: left } : link;
    });
  if (related) {
    const left = d.relationCitations!.filter((c) => !mine(c));
    if (left.length) next.relationCitations = left;
    else delete next.relationCitations;
  }
  return next;
}

/** The makers and parents a reading names for one system, whether or not the entry could take them. */
export interface StatedLinks {
  /** As `organizationKey` spells them. */
  makers: ReadonlySet<string>;
  parents: ReadonlySet<string>;
}

/**
 * What readings of one entry state; `canon` as in `withRelationCitations`. A reply may list the
 * system under the entry's name in one place and its own spelling in another, so both are looked up.
 */
export function statedLinks(
  readings: readonly Extraction[],
  entry: Pick<Drone, "id" | "name">,
  canon: (id: string) => string,
): StatedLinks {
  const own = readings.flatMap((e) => [
    e,
    ...readingsOfSystem(e, e),
    ...readingsOfSystem(e, { name: entry.name, matchId: entry.id }),
  ]);
  return {
    makers: new Set(own.flatMap((r) => (r.manufacturer ? [organizationKey(r.manufacturer)] : []))),
    parents: new Set(
      own.flatMap((r) => ("variantOf" in r && r.variantOf ? [canon(r.variantOf)] : [])),
    ),
  };
}

/**
 * The entry a post was read for again (`after`), with the quotes its earlier reading gave and the new
 * one is silent on: a model that leaves out the maker has said nothing against it. A quote comes back
 * when it still stands in the post (`holds`), its link is there, and the new reading does not state
 * another maker or parent. That is asked of the reading (`stated`) and not of the entry, which may
 * have refused the new parent, or hold the new maker on the entry it is merged into.
 */
export function withUnansweredCitations(
  before: Drone,
  after: Drone,
  stated: StatedLinks,
  mine: Mine,
  holds: (quote: string) => boolean,
  canon: (id: string) => string,
): Drone {
  const back = (c: LinkCitation) => mine(c) && !!c.quote && holds(c.quote);
  const unanswered = (said: ReadonlySet<string>, id: string) => !said.size || said.has(id);
  const links = after.organizationLinks ?? [];
  const organizationLinks = links.map((l) => {
    if (l.role === "manufacturer" && !unanswered(stated.makers, l.organizationId)) return l;
    const old = before.organizationLinks
      ?.find((o) => o.organizationId === l.organizationId && o.role === l.role)
      ?.citations?.filter(back);
    return old?.length ? citationsWith(l, old) : l;
  });
  const relations = (before.relationCitations ?? []).filter(
    (c) =>
      back(c) && (c.kind !== "variant_of" || unanswered(stated.parents, canon(c.targetSystemId))),
  );
  const next = organizationLinks.some((l, i) => l !== links[i])
    ? { ...after, organizationLinks }
    : after;
  return relations.length ? withRelationCitations(next, relations) : next;
}

/**
 * The first sentence of the post that names both systems, as the post writes it. Where a name of one
 * holds a name of the other ("Bayraktar", "Bayraktar TB2") it may be one mention and does not count.
 */
export function passageNamingBoth(text: string, a: Drone, b: Drone): string | undefined {
  const named = (sentence: string, d: Drone) =>
    catalogNames(d).filter((n) => mentionsName(sentence, n));
  const apart = (x: string, y: string) => {
    const [p, q] = [fold(x), fold(y)];
    return !p.includes(q) && !q.includes(p);
  };
  return rawSentencesOf(text)
    .map((s) => s.trim())
    .find((s) => {
      if (s.length > MAX_PASSAGE_CHARS) return false;
      const ofA = named(s, a);
      const ofB = ofA.length ? named(s, b) : [];
      return ofB.length > 0 && ofB.every((y) => ofA.every((x) => apart(x, y)));
    });
}

type Quoted = Pick<
  SystemExtraction,
  "manufacturer" | "manufacturerEvidence" | "variantOf" | "variantOfEvidence"
>;

/**
 * The quotes for the maker and the parent `kept` names, from the first reading that gives one for
 * that same maker or parent: a union of two readings must not put one's quote on the other's maker.
 */
export function linkQuotes(
  kept: Pick<Quoted, "manufacturer" | "variantOf">,
  readings: readonly Quoted[],
): Pick<Quoted, "manufacturerEvidence" | "variantOfEvidence"> {
  const maker = kept.manufacturer && organizationKey(kept.manufacturer);
  const manufacturerEvidence =
    maker &&
    readings.find(
      (r) => r.manufacturerEvidence && r.manufacturer && organizationKey(r.manufacturer) === maker,
    )?.manufacturerEvidence;
  const variantOfEvidence =
    kept.variantOf &&
    readings.find((r) => r.variantOfEvidence && r.variantOf === kept.variantOf)?.variantOfEvidence;
  return {
    ...(manufacturerEvidence ? { manufacturerEvidence } : {}),
    ...(variantOfEvidence ? { variantOfEvidence } : {}),
  };
}

/** A reading without its quotes, for `linkQuotes` to put the right ones on. */
export function unquoted<T extends Quoted>(
  reading: T,
): Omit<T, "manufacturerEvidence" | "variantOfEvidence"> {
  const { manufacturerEvidence: _maker, variantOfEvidence: _parent, ...rest } = reading;
  void [_maker, _parent];
  return rest;
}

/**
 * The parent a reading states for one system, with its passage. The prompt asks for it in the
 * system's own slice, and a model may give it there, in `systems`, or in both.
 */
export function statedParent(
  e: Extraction,
  names: readonly { name?: string | undefined; matchId?: string | undefined }[],
): { id: string; quote?: string | undefined } | undefined {
  const readings = names.flatMap((s) => readingsOfSystem(e, s));
  const self = new Set(names.map((s) => s.matchId));
  const id = readings.find((r) => r.variantOf && !self.has(r.variantOf))?.variantOf;
  return id ? { id, quote: linkQuotes({ variantOf: id }, readings).variantOfEvidence } : undefined;
}

/** Everything a reading says of one system's maker and parent: its slice, its `systems` entry, the top. */
export function readingsOfSystem(
  e: Extraction,
  s: { name?: string | undefined; matchId?: string | undefined },
): Quoted[] {
  // Two entries of the catalogue may share a name, so a match decides where both sides have one.
  const same = (o: { name?: string; matchId?: string }) =>
    s.matchId && o.matchId
      ? o.matchId === s.matchId
      : !!s.name && !!o.name && fold(o.name) === fold(s.name);
  return [
    ...(e.systemExtractions ?? []).filter(same),
    ...(e.systems ?? []).filter(same),
    ...(same(e) ? [e] : []),
  ];
}

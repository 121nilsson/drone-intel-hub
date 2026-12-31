import { isReferenceClaim } from "@/entities/briefing/reference";
import { figureStanding, type FigureStanding } from "@/entities/drone/capabilities";
import { outletName } from "@/entities/briefing/outlets";
import { readFigure, type Consensus } from "@/entities/drone/consensus";
import { HEADLINE_MEASURES, inCatalogueScope } from "@/entities/drone/headline-count";
import { isoDay, publishedDay } from "@/entities/drone/picture-changes";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { unconfirmedReason } from "@/entities/drone/unconfirmed-reason";
import { clusterObservations } from "@/entities/drone/verification-sources";
import {
  claimInterest,
  profileOfClaim,
  sourceInterest,
  sourceProfiles,
  type SourceProfile,
} from "@/entities/source/source-interest";
import type { MonitoredSource } from "@/entities/source/types";
import { ROUNDING, apart, comparable, figureKey } from "./figures";

/**
 * Headline figures where two parties each state a value and the two are not the same: further apart than
 * two sources may round. Those with both sides confirmed come first: where one is not, the difference is
 * more likely a misreading of ours. The parties are the maker and everybody else, and, once the source
 * behind enough claims has a known kind and side, Russian against Ukrainian sources and official against
 * independent ones. It stands for as long as they differ, so it is no list of the week. Pure.
 */

/** The share of claims whose source has a known kind and side that the other groupings wait for. */
export const KNOWN_SHARE = 0.6;
export const MAX_SPLIT = 15;

/** What one party states, read as the catalogue reads a figure, from that party's claims alone. */
export interface Party {
  value: string;
  standing: FigureStanding;
  /** Outlets that give the value, three at most. */
  by: string[];
  /** Separate outlets that give it, and those of the party that give any value. */
  sources: number;
  of: number;
  /** Why an unconfirmed value is: part of a sentence, in the words of the claim's own record. */
  why?: string;
}

export interface SplitRow {
  /** `figureKey`. */
  key: string;
  id: string;
  name: string;
  /** As the attribute is stored, in the language of its report. */
  label: string;
  semantic: string;
  one: Party;
  other: Party;
  /** Further apart than two sources may be without disagreeing. */
  far: boolean;
  /** What the catalogue shows now, and whose value that is. */
  shown: { value: string; standing: FigureStanding; disputed: boolean };
  shows: "one" | "other" | "both" | "neither";
  /** The day from which both values had been stated; the day we read one that has no date. */
  since: string;
  dated: boolean;
  /** The entry's maker, where it is not the source that speaks as one. */
  entryMaker?: string;
}

export interface Split {
  rows: SplitRow[];
  over: number;
  /** Of `over`, those with both sides confirmed. */
  confirmed: number;
  /** Headline figures on which both parties state a value. */
  figures: number;
  /** Of those, the ones that could not be compared: a side without a number, or in another unit. */
  uncompared: number;
}

export interface Known {
  /** Claims from posts, and those from a source whose kind and side are known. */
  claims: number;
  known: number;
  need: number;
}

export interface WhoSays {
  maker: Split;
  known: Known;
  /** Russian against Ukrainian sources, and official against independent; absent until `known` is there. */
  sides?: Split;
  official?: Split;
}

export interface WhoSaysInput {
  view: readonly Drone[];
  sources: readonly MonitoredSource[];
  publishedAt: ReadonlyMap<string, string>;
  networks?: ReadonlyMap<string, string> | undefined;
}

type Side = "one" | "other" | undefined;

const byKind = (p: SourceProfile | undefined): Side =>
  p?.kind === "official" ? "one" : p?.alignment === "independent" ? "other" : undefined;
const bySide = (p: SourceProfile | undefined): Side =>
  p?.alignment === "RU" ? "one" : p?.alignment === "UA" ? "other" : undefined;

/** Claims a report made: starting data and an encyclopedia are nobody's word here. */
const reported = (claims: readonly SpecClaim[]) =>
  claims.filter((c) => c.sourceId && !isReferenceClaim(c));

/** Systems read in one step. */
const STEP_SYSTEMS = 200;

export function* whoSays(input: WhoSaysInput): Generator<void, WhoSays> {
  const { view, networks } = input;
  const profiles = sourceProfiles(input.sources);
  let claims = 0;
  let known = 0;
  for (const d of view)
    for (const c of d.specs.flatMap((s) => reported(s.claims))) {
      const source = profileOfClaim(c, profiles);
      claims++;
      if (source?.kind && source.alignment) known++;
    }
  yield;

  /** A maker speaks of its own system: one that writes of another's is anybody else. */
  const isMaker = (c: SpecClaim, d: Drone) =>
    profileOfClaim(c, profiles)?.kind === "manufacturer" &&
    claimInterest(c, profiles, d) === "own_side";
  /** Whether a maker's source goes by the entry's own maker, and not only by its country. */
  const named = (c: SpecClaim, d: Drone) =>
    sourceInterest(profileOfClaim(c, profiles), { ...d, origin: "??" }) === "own_side";

  function* split(
    of: (c: SpecClaim, d: Drone) => Side,
    /** The entry's maker, when the first party goes by another name. */
    makerBeside?: (own: readonly SpecClaim[], d: Drone) => string | undefined,
  ): Generator<void, Split> {
    const rows: SplitRow[] = [];
    let figures = 0;
    let uncompared = 0;
    for (const [i, d] of view.entries()) {
      if (i % STEP_SYSTEMS === STEP_SYSTEMS - 1) yield;
      if (!inCatalogueScope(d)) continue;
      for (const spec of d.specs) {
        if (!HEADLINE_MEASURES.has(attributeSemantic(spec))) continue;
        const said = { one: [] as SpecClaim[], other: [] as SpecClaim[] };
        for (const c of reported(spec.claims)) {
          const side = of(c, d);
          if (side) said[side].push(c);
        }
        if (!said.one.length || !said.other.length) continue;
        const [one, other] = [said.one, said.other].map((c) => partyOf(spec, c, networks));
        if (!one || !other) continue;
        figures++;
        if (!comparable(one.figure, other.figure)) uncompared++;
        if (!apart(spec, one.figure, other.figure, ROUNDING)) continue;
        const entryMaker = makerBeside?.(said.one, d);
        rows.push({
          ...rowOf(d, spec, one, other, input.publishedAt),
          ...(entryMaker ? { entryMaker } : {}),
        });
      }
    }
    rows.sort(
      (a, b) =>
        Number(bothConfirmed(b)) - Number(bothConfirmed(a)) ||
        Number(b.far) - Number(a.far) ||
        b.since.localeCompare(a.since) ||
        a.key.localeCompare(b.key),
    );
    return {
      rows: rows.slice(0, MAX_SPLIT),
      over: rows.length,
      confirmed: rows.filter(bothConfirmed).length,
      figures,
      uncompared,
    };
  }

  const maker = yield* split(
    (c, d) => (isMaker(c, d) ? "one" : "other"),
    (own, d) => (own.some((c) => named(c, d)) ? undefined : d.manufacturer),
  );
  yield;
  const list: WhoSays = { maker, known: { claims, known, need: KNOWN_SHARE } };
  if (!isKnown(list.known)) return list;
  const sides = yield* split((c) => bySide(profileOfClaim(c, profiles)));
  yield;
  const official = yield* split((c) => byKind(profileOfClaim(c, profiles)));
  return { ...list, sides, official };
}

/** Enough claims have a source of known kind and side for the other groupings. */
export const isKnown = ({ claims, known, need }: Known): boolean =>
  claims > 0 && known / claims >= need;

export const bothConfirmed = (r: Pick<SplitRow, "one" | "other">): boolean =>
  r.one.standing === "confirmed" && r.other.standing === "confirmed";

interface Stated {
  party: Party;
  figure: Consensus;
  /** The claims that give the value. */
  giving: SpecClaim[];
}

/** Undefined when none of the claims counts, as when every one was rejected. */
function partyOf(
  spec: SpecAttribute,
  claims: SpecClaim[],
  networks: ReadonlyMap<string, string> | undefined,
): Stated | undefined {
  const mine = { ...spec, claims };
  const { figure, sources } = readFigure(mine);
  if (!sources.length) return undefined;
  // A range or a bound is given by no point, so then every counted source speaks for it.
  const same = sources.filter((s) => s.gives === "figure");
  const giving = (same.length ? same : sources).flatMap((s) => s.speaking);
  const separate = (of: readonly SpecClaim[]) => clusterObservations(of, { networks }).length;
  const standing = figureStanding(mine, figure);
  const why = standing === "unconfirmed" && unconfirmedReason({ claims: giving })?.why;
  return {
    figure,
    giving,
    party: {
      value: figure.display,
      standing,
      by: [...new Set(giving.map((c) => outletName(c.source)))].slice(0, 3),
      sources: separate(giving),
      of: separate(sources.flatMap((s) => s.claims)),
      ...(why ? { why } : {}),
    },
  };
}

function rowOf(
  d: Drone,
  spec: SpecAttribute,
  one: Stated,
  other: Stated,
  publishedAt: ReadonlyMap<string, string>,
): SplitRow {
  const { figure } = readFigure(spec);
  const isOne = !apart(spec, one.figure, figure, ROUNDING);
  const isOther = !apart(spec, other.figure, figure, ROUNDING);
  const firsts = [one, other].map(({ giving }) =>
    giving
      .map((c) => {
        const day = publishedDay(c, { publishedAt });
        return { day: day || isoDay(c.date), dated: !!day };
      })
      .filter((x) => x.day)
      .reduce<{ day: string; dated: boolean } | undefined>(
        (a, b) => (a && a.day <= b.day ? a : b),
        undefined,
      ),
  );
  const since = firsts.reduce((a, b) => (a && b && b.day > a.day ? b : (a ?? b)));
  return {
    key: figureKey(d, spec),
    id: d.id,
    name: d.name,
    label: spec.label,
    semantic: attributeSemantic(spec),
    one: one.party,
    other: other.party,
    far: apart(spec, one.figure, other.figure),
    shown: {
      value: figure.display,
      standing: figureStanding(spec, figure),
      disputed: figure.disputed,
    },
    shows: isOne && isOther ? "both" : isOne ? "one" : isOther ? "other" : "neither",
    since: since?.day ?? "",
    dated: !!since?.dated,
  };
}

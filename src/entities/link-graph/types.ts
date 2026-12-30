import type { RelationKind } from "@/entities/drone/types";
import type { DealKind } from "@/entities/procurement/deal-kind";

/**
 * The catalogue as things and the links recorded between them: systems, the parts they carry, the
 * organisations behind them and the deals about them. Computed in the browser from what the store
 * holds, never stored. A link says what it rests on, and nothing here says that it is true.
 */

export type LinkNodeType = "system" | "part" | "family" | "organisation" | "deal";

export interface LinkNode {
  /** Stable and linkable: "system:…", "part:…", "family:…", "org:…", "deal:…". */
  id: string;
  type: LinkNodeType;
  label: string;
  /** Other names it is found by. */
  aliases: string[];
  /** The catalogue's id of a system, or of the record a deal is shown by. */
  refId?: string;
  /** A part whose maker differs between reports: which one this is, or that none is stated. */
  maker?: string;
  /** Families: what the shared name is the name of. */
  family?: FamilySort;
  /** Deals: what the sum is. */
  deal?: DealKind;
  /** Deals: systems it is filed under that its quote is not about. No link is drawn to them. */
  unnamedSystems?: number;
}

/** What the name a family is grouped by stands for. */
export type FamilySort = "product" | "designation" | "service";

export type LinkKind =
  | RelationKind
  | "carries"
  | "part_made_by"
  | "made_by"
  | "deal_for"
  | "supplied_by"
  | "bought_by"
  | "in_part_family"
  | "same_model_name"
  | "named_after_maker";

/**
 * What a link rests on, strongest first. Only what a rule can check: that a stored quote names
 * both ends, not that it says how they are connected ("Atlas M2 does not use Iris V3" names both).
 */
export type LinkBasis = "quoted" | "recorded" | "grouped";

/** One post behind a link. */
export interface LinkReport {
  text?: string;
  /** The post's own words, or the model's reason for what it read. A reason is never a quote. */
  textKind: "quote" | "reasoning" | "none";
  /** The quote was found by a rule in the stored post; no reading of the post gave it. */
  found?: true;
  /** The quote says that the system had the part, not that it has it (drone/earlier-use.ts). */
  earlier?: true;
  /** Which ends of the link the quote names. */
  names: { from: boolean; to: boolean };
  sourceId?: string;
  /** Where it was published, when the record says so. */
  source?: string;
  sourceUrl?: string;
  /**
   * What ties a deal to a system its quote does not name: the report's headline, which names that
   * one and no other (procurement/linking.ts), or an analyst.
   */
  linkedBy?: "headline" | "analyst";
  /** The entry it was filed under, when that one has since been merged into the system shown. */
  filedUnder?: string;
}

export interface LinkEdge {
  id: string;
  from: string;
  to: string;
  kind: LinkKind;
  basis: LinkBasis;
  /** One per post. Reports, not independent sources: a reprint is a report too. */
  reports: LinkReport[];
}

export interface LinkGraph {
  nodes: ReadonlyMap<string, LinkNode>;
  edges: readonly LinkEdge[];
  /** Links at each node, whichever end it is. */
  at: ReadonlyMap<string, readonly LinkEdge[]>;
  /** Ids that lead to a node under another one: merged entries, every record of a deal. */
  moved: ReadonlyMap<string, string>;
  /** Links from a deal to a system its quote is not about, left out. */
  unnamedDealSystems: number;
  /** Sums on the Procurement page that are no deal, left out. */
  notDeals: number;
}

export const otherEnd = (e: Pick<LinkEdge, "from" | "to">, id: string): string =>
  e.from === id ? e.to : e.from;

/** Reports whose quote names both ends: what makes a line solid, and two of them a thick one. */
export const quotedReports = (e: Pick<LinkEdge, "reports">): number =>
  e.reports.filter((r) => r.names.from && r.names.to).length;

/** Whether all that is reported of a system and its part is that it was so earlier. */
export const wasEarlier = (links: readonly LinkEdge[]): boolean => {
  const carries = links.filter((e) => e.kind === "carries");
  return (
    carries.length > 0 &&
    carries.every((e) => e.reports.length > 0 && e.reports.every((r) => r.earlier))
  );
};

/** Systems that carry a part of a family. */
export const systemsWith = (graph: LinkGraph, family: string): number =>
  new Set(
    (graph.at.get(family) ?? []).flatMap((e) =>
      (graph.at.get(e.from) ?? []).flatMap((x) => (x.kind === "carries" ? [x.from] : [])),
    ),
  ).size;

/** The node an id leads to: its own, or the one it has moved to. */
export function nodeFor(graph: LinkGraph, id: string): LinkNode | undefined {
  return graph.nodes.get(id) ?? graph.nodes.get(graph.moved.get(id) ?? "");
}

import { KINDS, isWeakKind } from "@/entities/link-graph/kinds";
import type { DealKind } from "@/entities/procurement/deal-kind";
import type { DrawnEdge } from "@/entities/link-graph/neighbourhood";
import {
  otherEnd,
  quotedReports,
  systemsWith,
  wasEarlier,
  type FamilySort,
  type LinkBasis,
  type LinkEdge,
  type LinkGraph,
  type LinkKind,
  type LinkNode,
  type LinkNodeType,
  type LinkReport,
} from "@/entities/link-graph/types";

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const BASIS_LABEL: Record<LinkBasis, string> = {
  quoted: "A quote names both",
  recorded: "No quote names both",
  grouped: "Matched by part name",
};

/** Reports whose quote names both ends. Only a link of the graph's own has them, not a folded one. */
export const quotedIn = (e: DrawnEdge): number =>
  e.basis === "quoted" ? Math.max(...e.links.map(quotedReports)) : 0;

/** Beside a part its system is only reported to have had (entities/drone/earlier-use.ts). */
export const EARLIER_USE = "Earlier use. No report here says it is still so.";

export const basisText = (e: DrawnEdge): string => {
  const n = quotedIn(e);
  return n > 1 ? `Quotes in ${n} reports name both` : BASIS_LABEL[e.basis];
};

/** The parts a folded line stands for, by name; empty for a link of the graph's own. */
export function foldedNames(graph: LinkGraph, e: DrawnEdge): string[] {
  const ends = e.links.flatMap((l) => [
    ...(l.from === e.from ? [] : [l.from]),
    ...(l.to === e.to ? [] : [l.to]),
  ]);
  return [...new Set(ends)].map((id) => graph.nodes.get(id)?.label ?? id);
}

/** How the link reads from one of its ends: "has the part", "is a part of", "had the part". */
export const kindFrom = (e: DrawnEdge | LinkEdge, id: string): string => {
  const kind = KINDS[e.kind];
  const earlier = wasEarlier("links" in e ? e.links : [e]) && kind.earlier;
  return (earlier || kind)[e.from === id ? "label" : "inverse"];
};

const TYPE_ORDER: Record<LinkNodeType, number> = {
  system: 0,
  family: 1,
  part: 2,
  organisation: 3,
  deal: 4,
};
const BASIS_ORDER: Record<LinkBasis, number> = { quoted: 0, recorded: 1, grouped: 2 };

/** A node's links as a list reads best: by what they lead to, the best supported first. */
export function inOrder(graph: LinkGraph, links: readonly DrawnEdge[], from: string): DrawnEdge[] {
  const far = (e: DrawnEdge) => graph.nodes.get(otherEnd(e, from))!;
  return [...links].sort((a, b) => {
    const [x, y] = [far(a), far(b)];
    return (
      TYPE_ORDER[x.type] - TYPE_ORDER[y.type] ||
      a.kind.localeCompare(b.kind) ||
      BASIS_ORDER[a.basis] - BASIS_ORDER[b.basis] ||
      quotedIn(b) - quotedIn(a) ||
      x.label.localeCompare(y.label)
    );
  });
}

/** What a reading by hand was asked of each kind that has been read. */
const WHAT_WAS_RIGHT: Partial<Record<LinkKind, string>> = {
  carries: "The part was right in",
  deal_for: "The system was right in",
  supplied_by: "The supplier was right in",
  bought_by: "The buyer was right in",
  made_by: "The maker was right in",
};

/** How often a quote that names both is right about the link. Of the kind, never of this link. */
export function reliability(e: DrawnEdge): { text: string; weak: boolean } | undefined {
  const m = KINDS[e.kind].measured;
  if (!m || e.basis !== "quoted") return undefined;
  if (m.foundOnly && !e.links.some((l) => l.reports.some((r) => r.found))) return undefined;
  return {
    text: `${WHAT_WAS_RIGHT[e.kind] ?? "The link was right in"} ${m.right} of ${m.read} such quotes read by hand (${m.at}).`,
    weak: isWeakKind(e.kind),
  };
}

const FAMILY_NAME: Record<FamilySort, string> = {
  product: "Part family",
  designation: "Model name",
  service: "Service",
};

const DEAL_NAME: Partial<Record<DealKind, string>> = {
  contract: "Contract",
  budget: "Budget",
  aid: "Aid",
};

/** What a node is, in one line. */
export function nodeText(graph: LinkGraph, n: LinkNode): string {
  switch (n.type) {
    case "system":
      return "System";
    case "organisation":
      return "Organisation";
    case "deal":
      return (n.deal && DEAL_NAME[n.deal]) ?? "Sum, kind not stated";
    case "part":
      return n.maker ? `Part, ${n.maker}` : "Part";
    case "family":
      return `${FAMILY_NAME[n.family ?? "product"]} in ${plural(systemsWith(graph, n.id), "system")}`;
  }
}

/** What there is to know of a node that its links do not say. */
export function nodeNote(n: LinkNode): string | undefined {
  if (n.type === "family") return "Matched by name: two systems here may carry different models.";
  if (n.type === "deal" && n.unnamedSystems)
    return `Also filed under ${plural(n.unnamedSystems, "system")} its quote is not about, not drawn.`;
  return undefined;
}

/** Why a report does not make its link solid; undefined when it does. */
export function whyNotQuoted(r: LinkReport, from: string, to: string): string | undefined {
  if (r.linkedBy === "headline")
    return `The report's headline names ${to}, ${r.textKind === "none" ? "no quote is stored" : "the quote does not"}`;
  if (r.linkedBy === "analyst") return `An analyst tied it to ${to}`;
  if (r.textKind === "none") return "No quote is stored";
  if (r.textKind === "reasoning") return "The model's reason, not a quote";
  if (r.names.from && r.names.to) return undefined;
  if (!r.names.from && !r.names.to) return "The quote names neither";
  return `The quote does not name ${r.names.from ? to : from}`;
}

/** What a link rests on when no report is behind it. */
export function withoutReport(e: LinkEdge): string {
  if (e.kind === "same_model_name")
    return "One of them has no maker stated, so they may be different parts.";
  if (e.basis === "grouped") return "No report says so.";
  return "No post is stored.";
}

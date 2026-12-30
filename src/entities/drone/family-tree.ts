import { evidenceOf } from "./evidence";
import { familyProposals, type FamilyProposal } from "./family-audit";
import { declined, storedEdges } from "./system-hierarchy";
import type { Drone, NameOf } from "./types";

/**
 * The catalogue's families as trees: every entry that others descend from, with its variants under
 * it, and the variants the family audit only suggests in the place they would take. A suggestion is
 * marked and counts as no variant. Pure.
 */
export interface FamilyNode {
  drone: Drone;
  children: FamilyNode[];
  /** Set where the link is only suggested; such a node has no children here. */
  suggestion?: Extract<FamilyProposal, { kind: "variant_link" }>;
  /** The entry reads as a family and is not classed one yet. */
  classing?: Extract<FamilyProposal, { kind: "family_class" }>;
}

export interface FamilyTree {
  root: FamilyNode;
  /** Linked variants at any depth, and how many of them have a confirmed figure. */
  variants: number;
  confirmed: number;
  suggested: number;
}

const byName = (nameOf: NameOf) => (a: FamilyNode, b: FamilyNode) =>
  Number(!!a.suggestion) - Number(!!b.suggestion) ||
  nameOf(a.drone).localeCompare(nameOf(b.drone), undefined, { numeric: true });

/**
 * The parent of every entry that has one, by the rule of `parentOf` (system-hierarchy.ts) and from
 * one pass: asked entry by entry it reads the whole catalogue for each.
 */
function parents(catalog: readonly Drone[], byId: ReadonlyMap<string, Drone>): Map<string, string> {
  const listed = new Map<string, string>();
  for (const d of catalog)
    for (const id of d.variantIds ?? []) {
      const child = byId.get(id);
      if (child && !listed.has(id) && !declined(child, d.id, "variant_of")) listed.set(id, d.id);
    }
  const out = new Map<string, string>();
  for (const d of catalog) {
    const edges = storedEdges(d).filter((e) => byId.has(e.to));
    const to = (kind: string) => edges.find((e) => e.kind === kind)?.to;
    const p = to("variant_of") ?? listed.get(d.id) ?? to("derived_from");
    if (p && p !== d.id) out.set(d.id, p);
  }
  return out;
}

export function familyTrees(
  catalog: readonly Drone[],
  proposals: readonly FamilyProposal[] = familyProposals(catalog),
  /** The names the trees are sorted by. */
  nameOf: NameOf = (d) => d.name,
): FamilyTree[] {
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const parent = parents(catalog, byId);
  // Stored links can run in a circle (A variant of B, B of A): the first entry met is the top.
  for (const d of catalog) {
    const seen = new Set([d.id]);
    let at = d.id;
    for (let up = parent.get(at); up; up = parent.get(at)) {
      if (seen.has(up)) {
        parent.delete(at);
        break;
      }
      seen.add(up);
      at = up;
    }
  }
  const under = new Map<string, string[]>();
  for (const [child, p] of parent) under.set(p, [...(under.get(p) ?? []), child]);
  const suggested = new Map<string, Extract<FamilyProposal, { kind: "variant_link" }>[]>();
  const classing = new Map<string, Extract<FamilyProposal, { kind: "family_class" }>>();
  for (const p of proposals) {
    if (p.kind === "variant_link")
      suggested.set(p.targetId, [...(suggested.get(p.targetId) ?? []), p]);
    if (p.kind === "family_class") classing.set(p.droneId, p);
  }
  const node = (id: string): FamilyNode => ({
    drone: byId.get(id)!,
    ...(classing.has(id) ? { classing: classing.get(id)! } : {}),
    children: [
      ...(under.get(id) ?? []).map(node),
      ...(suggested.get(id) ?? []).map((s) => ({
        drone: byId.get(s.sourceId)!,
        children: [],
        suggestion: s,
      })),
    ].sort(byName(nameOf)),
  });
  const all = (n: FamilyNode): FamilyNode[] => n.children.flatMap((c) => [c, ...all(c)]);
  return catalog
    .filter((d) => !parent.has(d.id) && (under.has(d.id) || suggested.has(d.id)))
    .map((d): FamilyTree => {
      const root = node(d.id);
      const nodes = all(root);
      const linked = nodes.filter((n) => !n.suggestion);
      return {
        root,
        variants: linked.length,
        confirmed: linked.filter((n) => evidenceOf(n.drone).level === "confirmed").length,
        suggested: nodes.length - linked.length,
      };
    })
    .sort(
      (a, b) =>
        b.variants - a.variants ||
        b.suggested - a.suggested ||
        nameOf(a.root.drone).localeCompare(nameOf(b.root.drone)),
    );
}

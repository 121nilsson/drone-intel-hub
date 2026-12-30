import { phoneticKey } from "@/entities/drone/name-key";
import { groups } from "./groups";
import { withoutLegalForm } from "./organisations";
import { otherEnd, wasEarlier, type LinkGraph, type LinkKind, type LinkNode } from "./types";

/** One uncommon part, or part family, in systems that nothing else recorded ties together. */
export interface Finding {
  node: LinkNode;
  /**
   * `makers` has one of several names that may be the same company. `earlier`: the reports say only
   * that the system had the part once.
   */
  systems: { node: LinkNode; makers: LinkNode[]; earlier: boolean }[];
  /** Other parts found in these systems, or in some of them, and in no other. */
  also: { node: LinkNode; systems: LinkNode[] }[];
}

/**
 * All that were found, read by hand against their posts: is the part in every system named? Three of
 * them told something new (Kometa, R500UR, Starlink).
 */
export const FINDINGS_READ = { right: 5, read: 5, at: "2026-12-29" };

/** Systems a part may be in and still be uncommon. */
const MAX_CARRIERS = 15;

/** What ties two systems together beyond a part they share. */
const TIES: ReadonlySet<LinkKind> = new Set<LinkKind>([
  "variant_of",
  "derived_from",
  "subsystem_of",
  "effector_for",
  "carried_by",
  "counterpart_to",
]);

/** The first word of each of a system's names, as it sounds: "Geran-2" and "Герань-5" share one. */
const stems = (n: LinkNode): Set<string> =>
  new Set(
    [n.label, ...n.aliases]
      .map((name) => phoneticKey(name.match(/\p{L}{3,}/u)?.[0] ?? ""))
      .filter(Boolean),
  );

/** The words of each of a maker's names, as they sound. */
const makerNames = (n: LinkNode): string[][] =>
  [n.label, ...n.aliases].map((name) =>
    withoutLegalForm(name)
      .split(/[^\p{L}\p{N}]+/u)
      .map(phoneticKey)
      .filter(Boolean),
  );

/**
 * Whether two makers may be one: Kalashnikov and Калашников, or Lockheed and Lockheed Martin. The
 * graph keeps them apart, since a guess must not join companies; nor may one tell them apart here.
 */
const maybeOne = (a: LinkNode, b: LinkNode): boolean =>
  a.id === b.id ||
  makerNames(a).some((x) =>
    makerNames(b).some((y) => {
      const n = Math.min(x.length, y.length);
      return n > 0 && x.slice(0, n).join(" ") === y.slice(0, n).join(" ");
    }),
  );

const meet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((x) => b.has(x));

/** Every system tied to another, directly or through others, under one id. */
function tied(graph: LinkGraph): (id: string) => string {
  const { root, join } = groups();
  for (const e of graph.edges) if (TIES.has(e.kind)) join(e.from, e.to);
  return root;
}

/**
 * Parts shared by systems that should have nothing to do with one another: both makers are known
 * and differ, no relation leads from one system to the other, and their names have nothing in
 * common. A maker nobody states is no different maker, so such a system is left out. The least
 * common part comes first.
 */
export function findings(graph: LinkGraph): Finding[] {
  const root = tied(graph);
  const at = (id: string) => graph.at.get(id) ?? [];
  const makersOf = (id: string) =>
    at(id).flatMap((e) => (e.kind === "made_by" && e.from === id ? [graph.nodes.get(e.to)!] : []));
  /** The part itself, or a family's parts. */
  const partsOf = (node: LinkNode) =>
    node.type === "part"
      ? [node.id]
      : at(node.id).flatMap((e) => (e.kind === "in_part_family" ? [otherEnd(e, node.id)] : []));
  const carriers = (id: string) =>
    at(id).flatMap((e) => (e.kind === "carries" && e.to === id ? [e.from] : []));

  const found: { node: LinkNode; carriers: number; systems: Set<string> }[] = [];
  for (const node of graph.nodes.values()) {
    if (node.type !== "part" && node.type !== "family") continue;
    const own = stems(node);
    const all = [...new Set(partsOf(node).flatMap(carriers))];
    if (all.length < 2 || all.length > MAX_CARRIERS) continue;
    const known = all.flatMap((id) => {
      const system = graph.nodes.get(id)!;
      const makers = makersOf(id);
      const names = stems(system);
      // The catalogue also has the antenna Kometa as a system: it does not carry itself.
      const itself = isNamedIn(system, node) || (node.type === "family" && meet(names, own));
      return makers.length && !itself ? [{ id, makers, names }] : [];
    });
    const systems = new Set<string>();
    for (const [i, a] of known.entries())
      for (const b of known.slice(i + 1))
        if (
          root(a.id) !== root(b.id) &&
          !meet(a.names, b.names) &&
          !a.makers.some((x) => b.makers.some((y) => maybeOne(x, y)))
        ) {
          systems.add(a.id);
          systems.add(b.id);
        }
    if (systems.size) found.push({ node, carriers: all.length, systems });
  }

  // "R500" and "R500UR" on the same missiles are one thing to look at.
  const bySize = [...found].sort(
    (a, b) => b.systems.size - a.systems.size || (a.node.id < b.node.id ? -1 : 1),
  );
  const systemsOf = (ids: ReadonlySet<string>) =>
    [...ids]
      .map((id) => graph.nodes.get(id)!)
      .sort((a, b) => a.label.localeCompare(b.label) || (a.id < b.id ? -1 : 1));
  const kept: ((typeof found)[number] & Pick<Finding, "also">)[] = [];
  for (const f of bySize) {
    const wider = kept.find((k) => [...f.systems].every((s) => k.systems.has(s)));
    if (wider) wider.also.push({ node: f.node, systems: systemsOf(f.systems) });
    else kept.push({ ...f, also: [] });
  }
  return kept
    .sort((a, b) => a.carriers - b.carriers || (a.node.id < b.node.id ? -1 : 1))
    .map(({ node, systems, also }) => ({
      node,
      also,
      systems: systemsOf(systems).map((s) => ({
        node: s,
        earlier: wasEarlier(partsOf(node).flatMap((p) => at(p).filter((e) => e.from === s.id))),
        makers: makersOf(s.id).reduce<LinkNode[]>(
          (all, m) => (all.some((x) => maybeOne(x, m)) ? all : [...all, m]),
          [],
        ),
      })),
    }));
}

/** Whether a part's name has the system's own whole name in it: "Kometa M8 antenna", Kometa. */
const isNamedIn = (system: LinkNode, part: LinkNode): boolean => {
  const words = part.label.split(/[^\p{L}\p{N}]+/u);
  // "Bird Eye 650" and "Kometa-M" are several words, so every run of them is looked at.
  const runs = new Set(
    words.flatMap((_, i) =>
      words.slice(i).map((_, n) => phoneticKey(words.slice(i, i + n + 1).join(" "))),
    ),
  );
  return [system.label, ...system.aliases].some((n) => {
    const name = phoneticKey(n);
    return name.length > 2 && runs.has(name);
  });
};

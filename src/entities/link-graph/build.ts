import { relationCitationsOf } from "@/entities/drone/link-citations";
import { declined, storedEdges } from "@/entities/drone/system-hierarchy";
import type { Drone, LinkCitation, RelationKind } from "@/entities/drone/types";
import { dealQuote, hasParties, isDeal } from "@/entities/procurement/deal-kind";
import { dealBuyers, dealGroupSteps, type DealGroup } from "@/entities/procurement/deals";
import { presentAmount } from "@/entities/procurement/display";
import { dealtIn, entryRef, hasName } from "@/entities/procurement/linking";
import type { Procurement } from "@/entities/procurement/types";
import { finish } from "@/lib/steps";
import { organisationName, organisationNames, organisationReader } from "./organisations";
import { makersDiffer, partNodes, type PartNode } from "./parts";
import { fold } from "@/entities/drone/verification-evidence";
import { basisOf, namesAny, onePerPost, systemNamer, type NamesSystem } from "./quote";
import type { LinkEdge, LinkGraph, LinkKind, LinkNode, LinkReport } from "./types";

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** Kinds that read the same from both ends: stored once, from the lower id. */
const SYMMETRIC: ReadonlySet<LinkKind> = new Set(["counterpart_to", "same_model_name"]);

/** Roles that say an organisation builds the system. An operator is no link here. */
const BUILDS: ReadonlySet<string> = new Set(["manufacturer", "developer"]);

/**
 * The link graph of the catalogue as `useDrones()` gives it (merged entries as one, retired ones
 * gone) and the deals. One pass, nothing stored, and the same graph whatever order either list is in.
 */
export function buildLinkGraph(
  drones: readonly Drone[],
  procurements: readonly Procurement[],
): LinkGraph {
  return finish(linkGraphSteps(drones, procurements));
}

/**
 * The same, stopping wherever it can be left for a while: it takes some hundred milliseconds, and
 * a page that does it in one go does not answer a click meanwhile.
 */
export function* linkGraphSteps(
  drones: readonly Drone[],
  procurements: readonly Procurement[],
): Generator<void, LinkGraph> {
  const systems = [...drones].sort(byId);
  const records = [...procurements].sort(byId);
  const g = new Builder();
  const visible = new Map<string, Drone>();
  for (const d of systems) {
    for (const id of d.viewOf ?? [d.id]) visible.set(id, d);
    visible.set(d.id, d);
  }
  for (const d of systems) {
    g.node({
      id: systemId(d),
      type: "system",
      label: d.name,
      aliases: [...new Set([d.cyrillic, ...d.aliases])].filter((n): n is string => !!n?.trim()),
      refId: d.id,
    });
    for (const id of d.viewOf ?? []) if (id !== d.id) g.moved.set(`system:${id}`, systemId(d));
  }

  yield;
  const names = [
    ...systems.flatMap((d) => [
      d.manufacturer ?? "",
      ...(d.organizationLinks ?? []).map((l) => l.name),
      ...(d.components ?? []).map((c) => c.manufacturer),
    ]),
    ...records.flatMap((p) => [p.company, ...dealBuyers(p).map((b) => b.name)]),
  ];
  const org = organisationReader(names);
  for (const [from, to] of org.moved) g.moved.set(`org:${from}`, `org:${to}`);
  const namesSystem = systemNamer();

  yield;
  yield* relations(g, systems, visible, namesSystem);
  yield* builders(g, systems, org, namesSystem);
  parts(g, yield* partNodes(systems, org, namesSystem), org);
  yield;
  yield* dealLinks(g, systems, visible, records, org);
  return g.done();
}

const systemId = (d: Pick<Drone, "id">) => `system:${d.id}`;

class Builder {
  readonly nodes = new Map<string, LinkNode>();
  readonly moved = new Map<string, string>();
  unnamedDealSystems = 0;
  notDeals = 0;
  private readonly links = new Map<
    string,
    { from: string; to: string; kind: LinkKind; reports: LinkReport[]; grouped: boolean }
  >();
  private readonly orgNames = new Map<string, Map<string, number>>();
  private readonly orgShort = new Map<string, Set<string>>();

  node(n: LinkNode) {
    this.nodes.set(n.id, n);
  }

  /** An organisation by its key; it is called what it is most often written. */
  org(key: string, name: string): string {
    const id = `org:${key}`;
    const own = organisationName(name);
    const names = this.orgNames.get(id) ?? new Map<string, number>();
    names.set(own, (names.get(own) ?? 0) + 1);
    this.orgNames.set(id, names);
    const short = this.orgShort.get(id) ?? new Set<string>();
    for (const n of organisationNames(name)) short.add(n);
    this.orgShort.set(id, short);
    return id;
  }

  link(from: string, to: string, kind: LinkKind, reports: LinkReport[], grouped = false): void {
    if (from === to) return;
    if (SYMMETRIC.has(kind) && to < from) return this.link(to, from, kind, reports, grouped);
    const key = `${from}|${kind}|${to}`;
    const has = this.links.get(key);
    if (has) has.reports.push(...reports);
    else this.links.set(key, { from, to, kind, reports: [...reports], grouped });
  }

  done(): LinkGraph {
    for (const [id, names] of this.orgNames) {
      const label = [...names].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0];
      const aliases = [...this.orgShort.get(id)!].filter((n) => n !== label).sort();
      this.node({ id, type: "organisation", label, aliases });
    }
    const edges = [...this.links]
      .map(([id, { grouped, ...l }]): LinkEdge => {
        const reports = onePerPost(l.reports);
        return { id, ...l, reports, basis: grouped ? "grouped" : basisOf(reports) };
      })
      .sort(byId);
    const at = new Map<string, LinkEdge[]>();
    for (const e of edges)
      for (const id of [e.from, e.to]) {
        const list = at.get(id);
        if (list) list.push(e);
        else at.set(id, [e]);
      }
    return {
      nodes: new Map([...this.nodes].sort(([a], [b]) => (a < b ? -1 : 1))),
      edges,
      at,
      moved: this.moved,
      unnamedDealSystems: this.unnamedDealSystems,
      notDeals: this.notDeals,
    };
  }
}

/** What a post says of a link. Only its own words can name anything; a reason is the model's. */
function cited(c: LinkCitation, names: (quote: string) => LinkReport["names"]): LinkReport {
  const text = c.quote ?? c.reasoning;
  return {
    ...(text ? { text } : {}),
    textKind: c.quote ? "quote" : c.reasoning ? "reasoning" : "none",
    names: c.quote ? names(c.quote) : { from: false, to: false },
    ...(c.quote && c.auto ? { found: true as const } : {}),
    sourceId: c.sourceId,
    ...(c.source ? { source: c.source } : {}),
  };
}

/** Text stored with a link before posts were: the model's words, and no one checked them. */
function reasoned(text: string | undefined, from: { sourceId?: string; source?: string }) {
  const said = text?.trim();
  if (!said && !from.sourceId) return [];
  const report: LinkReport = {
    ...(said ? { text: said } : {}),
    textKind: said ? "reasoning" : "none",
    names: { from: false, to: false },
    ...(from.sourceId ? { sourceId: from.sourceId } : {}),
    ...(from.source ? { source: from.source } : {}),
  };
  return [report];
}

/** The relations `resolveRelations` shows, each once. */
function* relations(
  g: Builder,
  systems: readonly Drone[],
  visible: ReadonlyMap<string, Drone>,
  namesSystem: NamesSystem,
): Generator<void> {
  const link = (from: Drone, to: Drone, kind: RelationKind, reports: LinkReport[]) => {
    const posts = relationCitationsOf(from, to, kind).map((c) =>
      cited(c, (q) => ({ from: namesSystem(q, from), to: namesSystem(q, to) })),
    );
    g.link(systemId(from), systemId(to), kind, [...posts, ...reports]);
  };
  for (const d of systems) {
    yield;
    for (const e of storedEdges(d)) {
      const target = visible.get(e.to);
      if (!target) continue;
      // A counterpart turned down on either side is no counterpart.
      if (e.kind === "counterpart_to" && declined(target, d.id, e.kind)) continue;
      link(d, target, e.kind, reasoned(e.claim?.evidence, e.claim ?? {}));
    }
    for (const id of d.variantIds ?? []) {
      const child = visible.get(id);
      if (child && !declined(child, d.id, "variant_of")) link(child, d, "variant_of", []);
    }
  }
}

/** Who builds each system. */
function* builders(
  g: Builder,
  systems: readonly Drone[],
  org: (n: string | undefined) => string,
  namesSystem: NamesSystem,
): Generator<void> {
  for (const d of systems) {
    yield;
    const own = org(d.manufacturer);
    if (own) g.link(systemId(d), g.org(own, d.manufacturer!), "made_by", []);
    for (const l of d.organizationLinks ?? []) {
      const key = BUILDS.has(l.role) ? org(l.name) : "";
      if (!key) continue;
      const posts = (l.citations ?? []).map((c) =>
        cited(c, (q) => ({ from: namesSystem(q, d), to: namesAny(q, organisationNames(l.name)) })),
      );
      // Stored without its post, the reason is of the post a citation has the same address for: one
      // report, not two.
      const post = l.source?.includes("://")
        ? l.citations?.find((c) => c.source === l.source)?.sourceId
        : undefined;
      const reason = l.evidence?.trim()
        ? reasoned(l.evidence, { source: l.source ?? "", ...(post ? { sourceId: post } : {}) })
        : [];
      g.link(systemId(d), g.org(key, l.name), "made_by", [...posts, ...reason]);
    }
  }
}

function parts(g: Builder, nodes: readonly PartNode[], org: (n: string | undefined) => string) {
  const sameName = new Map<string, PartNode[]>();
  const families = new Map<string, PartNode[]>();
  for (const p of nodes) {
    const maker = p.makerNames[0];
    g.node({
      id: p.id,
      type: "part",
      label: p.label,
      aliases: p.aliases,
      ...(maker ? { maker } : {}),
    });
    for (const [system, reports] of p.systems) g.link(`system:${system}`, p.id, "carries", reports);
    // Every spelling counts towards what the organisation is called; they are one key.
    const makers = p.makerNames.map((name) => g.org(org(name), name));
    if (makers[0]) g.link(p.id, makers[0], "part_made_by", p.madeBy);
    sameName.set(p.key, [...(sameName.get(p.key) ?? []), p]);
    if (p.family) families.set(p.family.key, [...(families.get(p.family.key) ?? []), p]);
  }
  const grouped = new Set<string>();
  for (const [key, members] of families) {
    const { label, sort } = members[0]!.family!;
    if (sort === "maker") {
      // Named after its maker in the part's own name, where no report gives one.
      for (const p of members)
        if (!p.maker) g.link(p.id, g.org(org(label), label), "named_after_maker", [], true);
      continue;
    }
    // One designation of two makers is two parts that happen to be numbered alike.
    if (members.length < 2 || (sort === "designation" && makersDiffer(members))) continue;
    const id = `family:${key}`;
    g.node({ id, type: "family", label, aliases: [], family: sort });
    for (const p of members) {
      grouped.add(p.id);
      g.link(p.id, id, "in_part_family", [], true);
    }
  }
  // The Supply chain page has one row for a part whoever made it: its key leads to the node most
  // systems carry.
  for (const [key, members] of sameName) {
    const [best] = [...members].sort(
      (a, b) => b.systems.size - a.systems.size || (a.id < b.id ? -1 : 1),
    );
    if (!g.nodes.has(`part:${key}`)) g.moved.set(`part:${key}`, best!.id);
  }
  // One model name, its maker stated on one system and not on another.
  for (const members of sameName.values()) {
    const shared = members.filter((p) => !p.id.includes("@"));
    if (shared.length < 2 || makersDiffer(shared)) continue;
    const [a, b] = shared as [PartNode, PartNode];
    if (!grouped.has(a.id) || !grouped.has(b.id)) g.link(a.id, b.id, "same_model_name", [], true);
  }
}

/**
 * The deals. A sum that is none (a unit price, a company's worth, a production rate) is left out,
 * and only a kind with two parties is drawn to a supplier and a buyer: read as deals, a quarter's
 * sales were "supplied by Raytheon" and an EU loan by the Commission.
 */
function* dealLinks(
  g: Builder,
  systems: readonly Drone[],
  visible: ReadonlyMap<string, Drone>,
  records: readonly Procurement[],
  org: (n: string | undefined) => string,
): Generator<void> {
  const byName = systemsByName(systems);
  for (const deal of yield* dealGroupSteps(records)) {
    yield;
    if (!isDeal(deal.kind)) {
      g.notDeals++;
      continue;
    }
    const id = `deal:${deal.contract.id}`;
    // Any record of the deal leads to it.
    for (const other of deal.ids) if (other !== deal.contract.id) g.moved.set(`deal:${other}`, id);
    const unnamed = new Set<string>();
    const drawn = new Set<string>();
    for (const p of deal.records) {
      const { quote } = dealQuote(p);
      const post = {
        ...(quote ? { text: quote } : {}),
        textKind: quote ? ("quote" as const) : ("none" as const),
        ...(p.sourceId ? { sourceId: p.sourceId } : {}),
        source: p.source,
        ...(p.sourceUrl ? { sourceUrl: p.sourceUrl } : {}),
      };
      // The quote is the deal's own, so it always names that end.
      const names = (to: boolean) => ({ from: !!quote, to });
      const about = new Map<Drone, string>();
      for (const ref of p.systemIds ?? []) {
        const d = visible.get(ref);
        if (d) about.set(d, ref);
      }
      // A name of an entry the deal has by its id is that one's, also where another has it too.
      const byId = [...about.keys()];
      for (const n of p.systemNames ?? []) {
        if (byId.some((d) => hasName(d, n))) continue;
        const d = byName.get(fold(n));
        if (d && !about.has(d)) about.set(d, d.id);
      }
      for (const [d, ref] of about) {
        const named = dealtIn(p, [entryRef(d)]).length > 0;
        const linkedBy = p.linksKept ? ("analyst" as const) : p.linkedBy;
        // Records from before a quote or a headline decided are filed under the post's first system.
        if (!named && !linkedBy) {
          unnamed.add(d.id);
          continue;
        }
        drawn.add(d.id);
        const filed = ref === d.id ? {} : { filedUnder: ref };
        g.link(id, systemId(d), "deal_for", [
          { ...post, ...filed, ...(named ? {} : { linkedBy }), names: names(named) },
        ]);
      }
      if (!hasParties(deal.kind)) continue;
      const supplier = org(p.company);
      if (supplier)
        g.link(id, g.org(supplier, p.company), "supplied_by", [
          { ...post, names: names(!!quote && namesAny(quote, organisationNames(p.company))) },
        ]);
      for (const b of dealBuyers(p)) {
        const key = org(b.name);
        if (!key) continue;
        g.link(id, g.org(key, b.name), "bought_by", [
          { ...post, names: names(!!quote && namesAny(quote, organisationNames(b.name))) },
        ]);
      }
    }
    const missing = [...unnamed].filter((s) => !drawn.has(s)).length;
    g.unnamedDealSystems += missing;
    g.node(dealNode(id, deal, missing));
  }
}

/**
 * The one system a name is written for. A system's own name goes before another's alias, and a name
 * two systems share at the same level is neither's.
 */
function systemsByName(systems: readonly Drone[]): ReadonlyMap<string, Drone> {
  const found = new Map<string, Drone>();
  const levels = [(d: Drone) => [d.name], (d: Drone) => [d.cyrillic ?? "", ...d.aliases]];
  const taken = new Set<string>();
  for (const namesOf of levels) {
    const here = new Map<string, Set<Drone>>();
    for (const d of systems)
      for (const n of namesOf(d).map(fold))
        if (n && !taken.has(n)) here.set(n, (here.get(n) ?? new Set()).add(d));
    for (const [n, ds] of here) {
      taken.add(n);
      if (ds.size === 1) found.set(n, [...ds][0]!);
    }
  }
  return found;
}

function dealNode(id: string, deal: DealGroup, unnamedSystems: number): LinkNode {
  const { contract } = deal;
  const what = contract.product || contract.program || contract.company;
  return {
    id,
    type: "deal",
    label: [presentAmount(contract).text, what].filter(Boolean).join(" · "),
    deal: deal.kind,
    aliases: [],
    refId: contract.id,
    ...(unnamedSystems ? { unnamedSystems } : {}),
  };
}

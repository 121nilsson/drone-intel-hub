import { statedParent } from "./link-citations";
import { numeralKey, trailingNumeral } from "./name-key";
import { declined, storedEdges } from "./system-hierarchy";
import type { Drone, Extraction } from "./types";

/**
 * Relationship edges from an extraction.
 *
 * The extractor already reports `systems[]` (with `matchId` / `variantOf`) and the pipeline
 * already persisted it on the candidate, but nothing ever turned those into catalog
 * relations. These helpers close that loop so counterpart links come from ingest instead of
 * being hand-maintained. Pure functions: callers own persistence.
 */

const norm = (s: string) => s.toLowerCase().normalize("NFKD").trim();

/**
 * Resolve one detected system name to a catalog id. Exact name and cyrillic matches win over
 * alias matches, because in this catalog a name can be another entry's alias (Shahed-136 is
 * also sold as Geran-2, while Geran-2 is a distinct designation) and picking the alias first
 * would misattribute reports to the wrong record.
 */
export function resolveSystemId(name: string, catalog: Drone[]): string | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const exact = catalog.find(
    (d) => norm(d.name) === n || (d.cyrillic ? norm(d.cyrillic) === n : false),
  );
  if (exact) return exact.id;
  // `aliases` is required by the type, but documents live in schemaless JSONB and can be
  // hand-edited or seeded externally, so tolerate a missing array rather than throwing.
  // Throwing here would abort an entire sync pass, not just one source.
  const alias = catalog.find((d) => (d.aliases ?? []).some((a) => norm(a) === n));
  if (alias) return alias.id;
  // Last: a name that is an entry's own name with its trailing Roman numeral read as the number
  // ("Geran IV" is "Geran-4"). Only when exactly one entry has it, and only where nothing
  // resolved before, so no existing resolution changes.
  const key = numeralKey(name);
  if (key.length < 3) return undefined;
  const own = catalog.filter((d) =>
    [d.name, d.cyrillic ?? ""].some(
      (x) => x && numeralKey(x) === key && (trailingNumeral(name) || trailingNumeral(x)),
    ),
  );
  return own.length === 1 ? own[0]!.id : undefined;
}

/**
 * Who is whose relative in the catalogue's variant tree: an entry's parents and their parents,
 * its variants and theirs, and the other variants of its parent. A "counterpart" in this
 * catalogue is a peer or adversary system that reports name together (the pipeline writes one
 * for every other system a post names), so a member of the same family is never one: the family
 * already lists it, as a variant. Pure.
 *
 * `declared` adds parent links an extraction states but the catalogue does not hold yet (a post
 * saying "Geran-3 is a variant of Geran"): [child id, parent id].
 */
export function familyIndex(
  catalog: readonly Drone[],
  declared: ReadonlyArray<[string, string]> = [],
) {
  const parents = new Map<string, Set<string>>();
  const children = new Map<string, Set<string>>();
  const link = (child: string, parent: string) => {
    if (child === parent) return;
    parents.set(child, (parents.get(child) ?? new Set()).add(parent));
    children.set(parent, (children.get(parent) ?? new Set()).add(child));
  };
  const byId = new Map(catalog.map((d) => [d.id, d]));
  for (const d of catalog) {
    for (const e of storedEdges(d)) if (e.kind === "variant_of") link(d.id, e.to);
    for (const id of d.variantIds ?? []) {
      const child = byId.get(id);
      if (child && !declined(child, d.id, "variant_of")) link(id, d.id);
    }
  }
  for (const [child, parent] of declared) link(child, parent);

  const walk = (from: string, next: Map<string, Set<string>>) => {
    const seen = new Set<string>();
    const todo = [from];
    while (todo.length) {
      for (const id of next.get(todo.pop()!) ?? []) {
        if (id === from || seen.has(id)) continue;
        seen.add(id);
        todo.push(id);
      }
    }
    return seen;
  };
  return {
    /** The entries stated as direct variants of `id`. */
    variantsOf: (id: string): ReadonlySet<string> => children.get(id) ?? new Set<string>(),
    /** Ancestors, descendants and siblings of `id`; never `id` itself. Symmetric. */
    relativesOf(id: string): Set<string> {
      const out = new Set([...walk(id, parents), ...walk(id, children)]);
      for (const p of parents.get(id) ?? []) for (const c of children.get(p) ?? []) out.add(c);
      out.delete(id);
      return out;
    },
  };
}

/**
 * Catalog ids this extraction says are related to `targetId`, excluding the target itself and the
 * target's own family: its variants, its parent and the siblings under that parent, whether the
 * catalogue already holds the link or only this extraction states it.
 * Reads `matchId` and `variantOf` first, then falls back to name resolution so a report
 * that names a known system without an explicit catalog id still links.
 */
export function counterpartIdsFor(
  extraction: Extraction,
  catalog: Drone[],
  targetId: string,
): string[] {
  const idOf = (name: string, matchId?: string) =>
    matchId && catalog.some((d) => d.id === matchId) ? matchId : resolveSystemId(name, catalog);
  const declared: Array<[string, string]> = [];
  for (const s of extraction.systems ?? []) {
    const own = idOf(s.name, s.matchId);
    const said = s.variantOf ?? statedParent(extraction, [s])?.id;
    const parent = said ? (idOf(said, said) ?? said) : undefined;
    if (own && parent) declared.push([own, parent]);
  }
  const relatives = familyIndex(catalog, declared).relativesOf(targetId);
  const ids = new Set<string>();
  for (const s of extraction.systems ?? []) {
    const candidates = [s.matchId, s.variantOf, resolveSystemId(s.name, catalog)].filter(
      (v): v is string => !!v,
    );
    for (const id of candidates) {
      if (id !== targetId && !relatives.has(id) && catalog.some((d) => d.id === id)) ids.add(id);
    }
  }
  return [...ids];
}

/**
 * An entry without the counterpart links that point at a relative of its own: the ids in
 * `counterpartIds` and the typed `counterpart_to` claims the catalogue carried over from them.
 * A link an analyst confirmed (`pairs` holds both orders of such a pair) and a verdict the analyst
 * recorded stay. Returns the entry itself when nothing goes.
 */
export function withoutRelativeCounterparts(
  drone: Drone,
  relatives: ReadonlySet<string>,
  analystPairs: ReadonlySet<string>,
  at: string,
): { drone: Drone; removed: string[] } {
  const goes = (id: string) => relatives.has(id) && !analystPairs.has(`${drone.id}|${id}`);
  const removed = new Set<string>();
  const ids = (drone.counterpartIds ?? []).filter((id) => {
    if (!goes(id)) return true;
    removed.add(id);
    return false;
  });
  const relations = (drone.relations ?? []).filter((r) => {
    if (r.kind !== "counterpart_to" || r.review || !goes(r.targetSystemId)) return true;
    removed.add(r.targetSystemId);
    return false;
  });
  if (!removed.size) return { drone, removed: [] };
  return {
    drone: {
      ...drone,
      counterpartIds: ids,
      ...(drone.relations ? { relations } : {}),
      updatedAt: at,
    },
    removed: [...removed],
  };
}

/** Both orders of every pair an analyst confirmed as counterparts. */
export function analystCounterpartPairs(catalog: readonly Drone[]): Set<string> {
  const out = new Set<string>();
  for (const d of catalog)
    for (const r of d.relations ?? [])
      if (
        r.kind === "counterpart_to" &&
        r.review?.by === "analyst" &&
        r.review.verdict === "confirmed"
      ) {
        out.add(`${d.id}|${r.targetSystemId}`);
        out.add(`${r.targetSystemId}|${d.id}`);
      }
  return out;
}

/**
 * Symmetric counterpart links: links A -> B and B -> A, so the graph can be traversed from
 * either end. Returns only the drones whose `counterpartIds` actually changed, including the
 * target when it gained links. Self-links are dropped and existing links preserved.
 */
export function linkCounterparts(target: Drone, linkIds: string[], catalog: Drone[]): Drone[] {
  const changed: Drone[] = [];
  const add = (drone: Drone, ids: string[]) => {
    const before = drone.counterpartIds.length;
    const next = [...new Set([...drone.counterpartIds, ...ids])].filter((id) => id !== drone.id);
    if (next.length === before) return;
    changed.push({ ...drone, counterpartIds: next });
  };

  // Only link ids that actually exist, otherwise the graph accumulates dangling edges.
  const others = [
    ...new Set(linkIds.filter((id) => id !== target.id && catalog.some((d) => d.id === id))),
  ];
  add(target, others);
  for (const id of others) {
    const other = catalog.find((d) => d.id === id);
    if (other) add(other, [target.id]);
  }
  return changed;
}

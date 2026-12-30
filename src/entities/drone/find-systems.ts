import type { Drone, NameOf } from "./types";

/** Systems by any of their names, the ones that start with what was typed first. */
export function findSystems(
  drones: readonly Drone[],
  typed: string,
  { limit = 8, nameOf = (d) => d.name }: { limit?: number; nameOf?: NameOf } = {},
): Drone[] {
  const needle = typed.trim().toLowerCase();
  if (!needle) return [];
  const rank = (d: Drone): number => {
    const names = [nameOf(d), d.name, d.cyrillic, ...d.aliases].flatMap((n) =>
      n ? [n.toLowerCase()] : [],
    );
    if (names[0] === needle) return 0;
    if (names[0]!.startsWith(needle)) return 1;
    if (names.some((n) => n.startsWith(needle))) return 2;
    return names.some((n) => n.includes(needle)) ? 3 : 4;
  };
  return drones
    .map((d) => ({ d, rank: rank(d) }))
    .filter((x) => x.rank < 4)
    .sort((x, y) => x.rank - y.rank || nameOf(x.d).localeCompare(nameOf(y.d)))
    .slice(0, limit)
    .map((x) => x.d);
}

/**
 * The one system a typed name is: as a list of names writes it, then by its own name, then by the name
 * it is shown by, unless two are shown alike.
 */
export function systemNamed(
  drones: readonly Drone[],
  typed: string,
  names: { of: NameOf; text: NameOf },
): Drone | undefined {
  const wanted = typed.trim().toLowerCase();
  if (!wanted) return undefined;
  const by = (nameOf: NameOf) => drones.filter((d) => nameOf(d).toLowerCase() === wanted);
  const shown = by(names.of);
  return by(names.text)[0] ?? by((d) => d.name)[0] ?? (shown.length === 1 ? shown[0] : undefined);
}

import type { Drone } from "@/entities/drone/types";

/** Systems by any of their names, the ones that start with what was typed first. */
export function findSystems(drones: readonly Drone[], typed: string, limit = 8): Drone[] {
  const needle = typed.trim().toLowerCase();
  if (!needle) return [];
  const rank = (d: Drone): number => {
    const names = [d.name, d.cyrillic, ...d.aliases].flatMap((n) => (n ? [n.toLowerCase()] : []));
    if (names[0] === needle) return 0;
    if (names[0]!.startsWith(needle)) return 1;
    if (names.some((n) => n.startsWith(needle))) return 2;
    return names.some((n) => n.includes(needle)) ? 3 : 4;
  };
  return drones
    .map((d) => ({ d, rank: rank(d) }))
    .filter((x) => x.rank < 4)
    .sort((x, y) => x.rank - y.rank || x.d.name.localeCompare(y.d.name))
    .slice(0, limit)
    .map((x) => x.d);
}

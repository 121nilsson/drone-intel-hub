import { outletKey } from "@/entities/source/outlet-record";

/** The outlet's name in a source string ("Outlet · https://…"). */
export const outletOf = (source: string): string => source.split(" · ")[0] ?? source;

/** The outlet without its feed: "Defense Express (UA RSS)" is Defense Express, as in `outletKey`. */
export const outletName = (source: string): string => {
  const name = outletOf(source);
  return name.replace(/\s*\(.*?\)/g, "").trim() || name;
};

/** The outlets behind some sources, by the name first met: two feeds of one outlet are one. */
export function distinctOutlets(sources: Iterable<string>): string[] {
  const byKey = new Map<string, string>();
  for (const s of sources) {
    const name = outletOf(s);
    const key = outletKey(s) || name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, name);
  }
  return [...byKey.values()];
}

/** "Militarnyi +2", for a cell with room for one name. */
export const outletsShort = (outlets: readonly string[]): string =>
  outlets.length > 1 ? `${outlets[0]} +${outlets.length - 1}` : (outlets[0] ?? "");

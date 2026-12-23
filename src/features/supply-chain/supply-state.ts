import type { PivotRow, SupplyPivot } from "@/entities/drone/supply-pivot";

export type SupplyTab = "components" | "makers" | "organisations";

export interface SupplySearch {
  tab?: SupplyTab;
  q?: string;
  /** The selected row's folded key (supply-pivot.ts), so a pivot can be linked. */
  sel?: string;
  /** Only rows carried by two or more systems. */
  multi?: true;
}

const TABS: readonly SupplyTab[] = ["organisations", "makers", "components"];
export const DEFAULT_TAB: SupplyTab = "organisations";

/** Shallow, forgiving parse of the URL: anything unknown is dropped. */
export function parseSupplySearch(s: Record<string, unknown>): SupplySearch {
  const tab = TABS.find((t) => t === s["tab"]);
  const str = (k: string) => (typeof s[k] === "string" && s[k] ? (s[k] as string) : undefined);
  const q = str("q");
  const sel = str("sel");
  return {
    ...(tab && tab !== DEFAULT_TAB ? { tab } : {}),
    ...(q ? { q } : {}),
    ...(sel ? { sel } : {}),
    ...(s["multi"] === true || s["multi"] === "true" || s["multi"] === 1 ? { multi: true } : {}),
  };
}

/** The row a key opens, also when the key is of a spelling that was joined into it. */
export const rowFor = (rows: readonly PivotRow[], key: string | undefined): PivotRow | undefined =>
  key === undefined
    ? undefined
    : (rows.find((r) => r.key === key) ?? rows.find((r) => r.spellings.some((s) => s.key === key)));

/**
 * The tab to show. A link with a row and no tab is from when components were the default, and the
 * dossier still writes them so: it opens on components when only that tab has the row.
 */
export function tabOf(url: SupplySearch, pivot: SupplyPivot): SupplyTab {
  if (url.tab) return url.tab;
  const onlyComponent =
    url.sel && !rowFor(pivot[DEFAULT_TAB], url.sel) && rowFor(pivot.components, url.sel);
  return onlyComponent ? "components" : DEFAULT_TAB;
}

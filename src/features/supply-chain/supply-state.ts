export type SupplyTab = "components" | "makers" | "organisations";

export interface SupplySearch {
  tab?: SupplyTab;
  q?: string;
  /** The selected row's folded key (supply-pivot.ts), so a pivot can be linked. */
  sel?: string;
  /** Only rows carried by two or more systems. */
  multi?: true;
}

const TABS: readonly SupplyTab[] = ["components", "makers", "organisations"];

/** Shallow, forgiving parse of the URL: anything unknown is dropped. */
export function parseSupplySearch(s: Record<string, unknown>): SupplySearch {
  const tab = TABS.find((t) => t === s["tab"]);
  const str = (k: string) => (typeof s[k] === "string" && s[k] ? (s[k] as string) : undefined);
  const q = str("q");
  const sel = str("sel");
  return {
    ...(tab && tab !== "components" ? { tab } : {}),
    ...(q ? { q } : {}),
    ...(sel ? { sel } : {}),
    ...(s["multi"] === true || s["multi"] === "true" || s["multi"] === 1 ? { multi: true } : {}),
  };
}

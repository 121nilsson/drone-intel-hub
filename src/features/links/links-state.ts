import type { LinkNodeType } from "@/entities/link-graph/types";

export type LinksView = "network" | "lanes" | "list";
/** What the legend turns on and off. A part family is shown with the parts. */
export type NodeGroup = "system" | "part" | "organisation" | "deal";
export const NODE_GROUPS: readonly NodeGroup[] = ["system", "part", "organisation", "deal"];

export type LinksTab = "explore" | "compare" | "findings";

/** Writes the page's state to the address. `push` makes it a step the reader can go back from. */
export type SetLinksUrl = (next: LinksSearch, opts?: { push?: boolean }) => void;

export interface LinksSearch {
  /** Unset: explore. */
  tab?: "compare" | "findings";
  /** The two that are compared. */
  a?: string;
  b?: string;
  /** The node in the middle (link-graph/address.ts). */
  focus?: string;
  /** Nodes whose neighbours are shown too. */
  open?: string[];
  /** Node groups shown; unset: all. */
  types?: NodeGroup[];
  /** Only links whose quote names both ends. */
  quoted?: true;
  /** Unset: the list on a phone, else the network. */
  view?: LinksView;
}

const VIEWS: readonly LinksView[] = ["network", "lanes", "list"];
/** Opened nodes a link carries at most, the last: past this it outgrows what others accept. */
const MAX_OPEN = 40;

const texts = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && !!x);

/** Shallow, forgiving parse of the URL: anything unknown is dropped. */
export function parseLinksSearch(s: Record<string, unknown>): LinksSearch {
  const tab = (["compare", "findings"] as const).find((t) => t === s["tab"]);
  const focus = texts(s["focus"])[0];
  const [a, b] = [texts(s["a"])[0], texts(s["b"])[0]];
  const open = [...new Set(texts(s["open"]))].slice(-MAX_OPEN);
  const named = texts(s["types"]);
  const types = NODE_GROUPS.filter((t) => named.includes(t));
  const view = VIEWS.find((v) => v === s["view"]);
  const quoted = s["quoted"] === true || s["quoted"] === "true" || s["quoted"] === 1;
  return {
    ...(tab ? { tab } : {}),
    ...(focus ? { focus } : {}),
    ...(a ? { a } : {}),
    ...(b ? { b } : {}),
    ...(focus && open.length ? { open } : {}),
    ...(types.length && types.length < NODE_GROUPS.length ? { types } : {}),
    ...(quoted ? { quoted: true } : {}),
    ...(view ? { view } : {}),
  };
}

/** Another node in the middle: what was opened belonged to the old one, the filters are the reader's. */
export const withFocus = (
  { open: _, tab: _t, ...rest }: LinksSearch,
  focus: string,
): LinksSearch => ({ ...rest, focus });

/** The other tab. Compare keeps a chosen pair, and else starts from what was looked at. */
export const withTab = ({ tab: _, ...rest }: LinksSearch, tab: LinksTab): LinksSearch => {
  if (tab === "explore") return rest;
  const start = tab === "compare" && !(rest.a && rest.b) && rest.focus !== rest.b && rest.focus;
  return { ...rest, tab, ...(start ? { a: start } : {}) };
};

export const withPair = (url: LinksSearch, a: string, b: string | undefined): LinksSearch =>
  parseLinksSearch({ ...url, tab: "compare", a, b });

export const withOpen = (url: LinksSearch, id: string, open: boolean): LinksSearch => {
  const others = (url.open ?? []).filter((x) => x !== id);
  return parseLinksSearch({ ...url, open: open ? [...others, id] : others });
};

/** One group on or off. With the last one off all come back: an empty drawing says nothing. */
export const withGroup = (url: LinksSearch, group: NodeGroup): LinksSearch => {
  const on = url.types ?? NODE_GROUPS;
  const types = on.includes(group) ? on.filter((t) => t !== group) : [...on, group];
  return parseLinksSearch({ ...url, types });
};

export const GROUP_LABEL: Record<NodeGroup, string> = {
  system: "Systems",
  part: "Parts",
  organisation: "Organisations",
  deal: "Deals",
};

export const nodeTypes = (groups: readonly NodeGroup[] | undefined) =>
  groups &&
  new Set<LinkNodeType>(
    groups.flatMap((g) => (g === "part" ? ["part", "family"] : [g]) as LinkNodeType[]),
  );

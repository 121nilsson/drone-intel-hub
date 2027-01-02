import { IMAGE_VIEWS, type ImageView } from "@/shared/contracts/image-library";

/** What the Images page shows, as its address. All pictures, from the newest, is the default. */
export interface ImagesSearch {
  tab?: "filter" | "charts";
  view?: ImageView;
  /** A system's id. */
  system?: string;
  /** How many pictures come before the first one shown; left out at the start. */
  from?: number;
}

/** Anything unknown is dropped, so a bad link opens the page instead of breaking it. */
export function parseImagesSearch(s: Record<string, unknown>): ImagesSearch {
  const view = IMAGE_VIEWS.find((v) => v === s["view"]);
  const system = typeof s["system"] === "string" ? s["system"].trim() : "";
  const from = Number(s["from"]);
  return {
    ...(s["tab"] === "filter" || s["tab"] === "charts" ? { tab: s["tab"] } : {}),
    ...(view && view !== "all" ? { view } : {}),
    ...(system && system.length <= 200 ? { system } : {}),
    ...(Number.isInteger(from) && from > 0 && from <= 10_000_000 ? { from } : {}),
  };
}

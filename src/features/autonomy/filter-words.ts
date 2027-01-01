import { pctPrecise } from "@/shared/ui/format";

/** How the panels of the picture filters write their counts and standings. */

export const count = (v: number) => v.toLocaleString("en-US");
export const share = (part: number, all: number) =>
  `${count(part)} of ${count(all)}${all ? ` (${pctPrecise(part / all)})` : ""}`;

export const STANDING = {
  "too few to tell": "too few to tell yet",
  "not decided": "not proven either way yet",
  "within budget": "proven under what stops it",
  "over budget": "proven over: it stops at its next run",
} as const;

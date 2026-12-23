import { countryName } from "@/entities/normalization/country";
import { dayText } from "@/shared/ui/event-labels";
import type { Standing } from "./source-status";

/** "HTTP 403, since 18 Oct 2026" */
export const brokenText = ({ reason, since }: Standing): string =>
  `${reason ?? "Fetches fail"}${since ? `, since ${dayText(since.slice(0, 10))}` : ""}`;

export const speaksForText = (alignment: string): string =>
  alignment === "independent" ? "Independent" : countryName(alignment);

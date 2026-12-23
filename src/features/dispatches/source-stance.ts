import type { MonitoredSource } from "@/entities/source/types";

/** Whose word a post is: "milblogger, speaks for RU". Empty for a source nobody has classified. */
export function sourceStance(s: Pick<MonitoredSource, "kind" | "alignment"> | undefined): string {
  const side = !s?.alignment
    ? ""
    : s.alignment === "independent"
      ? "independent"
      : `speaks for ${s.alignment}`;
  return [s?.kind ?? "", side].filter(Boolean).join(", ");
}

import { readTime } from "@/entities/dispatch/post-time";
import type { SpecClaim } from "./types";

/**
 * The day beside a claim's source, in words that say which day it is. A report's own date stands
 * bare. The day the catalogue read or was given a figure is never shown as if the report were from
 * then: a re-analysis rewrites it, so an article of 2 December read again on 24 December would look
 * three weeks newer than it is. `published` is the post's date, from a caller that has the post.
 */
export function claimDayText(claim: SpecClaim, published?: string): string {
  const day = (at: number | undefined) => (at ? new Date(at).toISOString().slice(0, 10) : "");
  const reported = day(readTime(published) ?? readTime(claim.publishedAt));
  if (reported) return reported;
  const held = day(readTime(claim.date));
  if (!held) return "";
  // The outlet and day an analyst put back on starting data: a label no report backs.
  if (claim.kept) return `labelled ${held}`;
  return `${claim.sourceId ? "read" : "added"} ${held}`;
}

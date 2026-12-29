import type { ReactNode } from "react";
import type { Capability } from "@/entities/drone/capabilities";
import { sourceRangeText, spreadText, type Consensus } from "@/entities/drone/consensus";
import { reasonText } from "@/entities/drone/unconfirmed-reason";
import { StandingTag } from "@/shared/ui/primitives";
import { previously, stepSources } from "./figure-change";
import { supportDetail } from "./source-profiles";
import { grouped, groupedSpread } from "@/shared/ui/format";

/** What each source stated as a range or bound, one line per source: never merged into one range. */
const statedRanges = (c: Consensus): string[] =>
  (c.explicitRanges ?? []).map(
    (r) => `${r.source.split(" · ")[0] ?? r.source}: ${sourceRangeText(r)}`,
  );

/** What else a source's report gives for the figure, one line per source. */
const alsoStated = (c: Consensus): string[] =>
  (c.alsoStated ?? []).map(
    (a) =>
      `${a.source.split(" · ")[0] ?? a.source} also gives ${a.values.map(grouped).join(", ")}. It may be for another version or condition.`,
  );

/** How a figure stands. Confirmed is plain text; the tags are for what a reader should mind. */
export function Standing({ of }: { of: Pick<Capability, "standing" | "figure"> }) {
  return (
    <>
      {of.figure.disputed && <StandingTag state="disputed" />}
      {of.standing === "unconfirmed" ? (
        <StandingTag state="unconfirmed" />
      ) : (
        <span className="text-xs text-muted-foreground">
          {of.standing === "confirmed" ? "Confirmed" : "Not checked"}
        </span>
      )}
    </>
  );
}

/** What a figure rests on: why it is unconfirmed, who stands behind it, and its sources. */
export function FigureDetails({ of, chips }: { of: Capability; chips: ReactNode }) {
  const { figure: c, reason, standing } = of;
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {reason && <p>{reasonText(reason)}</p>}
      {standing === "unchecked" && <p>No check has settled this figure yet.</p>}
      {c.disputed && <p>Its sources give values too far apart to be the same figure.</p>}
      {c.support && c.sources > 0 && <p>{supportDetail(c.support)}</p>}
      {!!c.unconfirmedClaims && (
        <p>
          {c.unconfirmedClaims} unconfirmed {c.unconfirmedClaims === 1 ? "claim" : "claims"} left
          out
        </p>
      )}
      {c.stepChange && (
        <p>
          {previously(c.stepChange)} · {stepSources(c.stepChange)}
        </p>
      )}
      {spreadText(c) && <p className="sm:hidden">Spread {groupedSpread(spreadText(c))}</p>}
      {[...alsoStated(c), ...statedRanges(c)].map((line) => (
        <p key={line}>{line}</p>
      ))}
      {chips}
    </div>
  );
}

import type { ReactNode } from "react";
import type { Capability } from "@/entities/drone/capabilities";
import { spreadText, type Consensus } from "@/entities/drone/consensus";
import { StandingTag } from "@/shared/ui/primitives";
import { previously, stepSources } from "./figure-change";
import { howKnown, readCorrectly, whoElse } from "./figure-questions";
import { useOutletNames } from "./source-profiles";
import { grouped, groupedSpread } from "@/shared/ui/format";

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

/**
 * What a figure rests on, as the three questions "Confirmed" does not tell apart: whether it was read
 * correctly, who else says so, and how it is known. The last is asked only where it has an answer.
 */
export function FigureDetails({ of, chips }: { of: Capability; chips: ReactNode }) {
  const { figure: c } = of;
  const names = useOutletNames();
  const who = whoElse(of, names);
  const known = howKnown(c.support);
  return (
    <div className="space-y-2 text-xs text-muted-foreground">
      <dl className="max-w-3xl space-y-2">
        <Question ask="Read correctly?">
          <p>{readCorrectly(of)}</p>
        </Question>
        <Question ask="Who else says so?">
          <p>{who.summary}</p>
          {who.lists.map((list) => (
            <div key={list.label}>
              {list.label && <p>{list.label}:</p>}
              <ul className="list-disc pl-4">
                {list.lines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
          {who.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </Question>
        {known && (
          <Question ask="How is it known?">
            <p>{known}</p>
          </Question>
        )}
      </dl>
      {c.stepChange && (
        <p>
          {previously(c.stepChange)} · {stepSources(c.stepChange)}
        </p>
      )}
      {spreadText(c) && <p className="sm:hidden">Spread {groupedSpread(spreadText(c))}</p>}
      {alsoStated(c).map((line) => (
        <p key={line}>{line}</p>
      ))}
      {chips}
    </div>
  );
}

function Question({ ask, children }: { ask: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-medium text-foreground">{ask}</dt>
      <dd className="space-y-0.5">{children}</dd>
    </div>
  );
}

import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { NewClaim } from "@/features/briefing/briefing-data";
import { newClaimsView } from "@/features/briefing/new-claims";
import { ListFilter } from "lucide-react";
import { BriefingPanel } from "./briefing-panel";
import { Btn, EmptyNote, Tag } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";

/** Lines shown before "Show all". */
const FIRST = 20;

/**
 * The week's new figures, one line per system, attribute and figure (features/briefing/
 * new-claims.ts). What is not a specification is left out and counted in one muted line.
 */
export function NewClaimsPanel({ claims }: { claims: readonly NewClaim[] }) {
  const view = useMemo(() => newClaimsView(claims), [claims]);
  const [all, setAll] = useState(false);
  const { leftOut } = view;
  const out = [
    leftOut.activity
      ? `${leftOut.activity} count${leftOut.activity === 1 ? "" : "s"} of events (launched, delivered and the like are not properties of a system)`
      : "",
    leftOut.money
      ? `${leftOut.money} contract or money figure${leftOut.money === 1 ? "" : "s"} (those belong to procurement)`
      : "",
    leftOut.rejected
      ? `${leftOut.rejected} rejected by the checks (they do not count in any figure)`
      : "",
  ].filter(Boolean);
  const lines = all ? view.lines : view.lines.slice(0, FIRST);
  return (
    <BriefingPanel
      icon={ListFilter}
      id="new-claims"
      title="New spec claims"
      right={
        <span className="text-xs text-muted-foreground">
          {view.shown} claim{view.shown === 1 ? "" : "s"} · {view.lines.length} figure
          {view.lines.length === 1 ? "" : "s"}
        </span>
      }
    >
      <ul className="divide-y">
        {lines.map((l) => (
          <li key={l.key} className="py-2.5 text-sm first:pt-0 last:pb-0">
            <Link
              to="/systems/$id"
              params={{ id: l.drone.id }}
              className="font-semibold hover:text-primary"
            >
              {l.drone.name}
            </Link>{" "}
            <span className="text-muted-foreground">{l.spec.label}:</span>{" "}
            <span className="font-mono">{l.figure}</span>
            {l.disputed && (
              <Tag
                tone="danger"
                mono={false}
                caps={false}
                className="ml-1.5 bg-destructive/10 align-middle font-medium"
              >
                Disputed
              </Tag>
            )}
            {l.unconfirmed && (
              <Tag
                tone="warning"
                mono={false}
                caps={false}
                className="ml-1.5 bg-warning/10 align-middle font-medium"
                title="No check could confirm this figure"
              >
                Unconfirmed
              </Tag>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {l.count > 1 ? `${l.count} reports · ` : ""}
              {l.outlets.slice(0, 3).join(", ")}
              {l.outlets.length > 3 ? ` +${l.outlets.length - 3}` : ""} · <TimeAgo iso={l.latest} />
            </p>
          </li>
        ))}
        {!view.lines.length && (
          <li>
            <EmptyNote>No new claims this week.</EmptyNote>
          </li>
        )}
      </ul>
      {view.lines.length > FIRST && (
        <Btn size="sm" variant="ghost" className="mt-3" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${view.lines.length}`}
        </Btn>
      )}
      {out.length > 0 && (
        <p className="mt-3 font-mono text-[11px] text-muted-foreground">
          Left out: {out.join("; ")}.
        </p>
      )}
    </BriefingPanel>
  );
}

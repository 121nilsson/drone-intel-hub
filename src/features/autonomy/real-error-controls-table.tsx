import {
  REAL_ERROR_ENOUGH,
  type RealErrorKind,
  type RealErrorRate,
  type RealErrorSummary,
} from "@/entities/drone/real-error-controls";
import { decidedStillNeeded, STRATUM_MIN } from "@/entities/drone/verifier-controls";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pctPrecise } from "@/shared/ui/format";

/**
 * The second reader on controls shaped like the errors real claims have (real-error-controls.ts).
 * They move no vote, and the section says so: it stands under the controls that do.
 */

const KIND: Record<RealErrorKind, { label: string; what: string }> = {
  wrong_attribute: {
    label: "Wrong attribute",
    what: "The figure is in the post, for another measure of the same system",
  },
  named_system: {
    label: "Another system in the post",
    what: "The figure is in the post, for another system it names",
  },
  one_off: {
    label: "One-off event",
    what: "A sentence about one flight is added, and asked about as a specification",
  },
};

/** "supported of decided" in posts, with the share and its bound once there are enough to speak of one. */
function rate(r: RealErrorRate) {
  const decided = r.supported + r.caught;
  if (!decided) return <span className="text-xs text-muted-foreground">none decided yet</span>;
  return (
    <span>
      <span className="font-mono whitespace-nowrap tabular-nums">
        {r.supported} of {decided}
      </span>{" "}
      {decided === 1 ? "post" : "posts"}
      <div className="text-xs text-muted-foreground">
        {decided < STRATUM_MIN
          ? "too few to tell"
          : `${pctPrecise(r.supported / decided)}, at most ${pctPrecise(r.bound)} (95 %)`}
      </div>
    </span>
  );
}

const columns: readonly Column<RealErrorSummary>[] = [
  {
    id: "kind",
    header: "Error",
    cell: (r) => (
      <div>
        {KIND[r.kind].label}
        <p className="text-xs font-normal text-muted-foreground">{KIND[r.kind].what}</p>
      </div>
    ),
  },
  {
    id: "asked",
    header: "Answers",
    cell: (r) => r.asked,
    align: "right",
    className: "font-mono whitespace-nowrap",
  },
  { id: "supported", header: "Supported by mistake", cell: rate },
  {
    id: "uncertain",
    header: "Posts it could not say",
    cell: (r) => r.uncertain,
    align: "right",
    className: "font-mono",
  },
  {
    id: "readers",
    header: "By reader",
    cell: (r) =>
      r.readers.length ? (
        <ul className="space-y-0.5 text-xs">
          {r.readers.map((x) => (
            <li key={x.model}>
              <span className="font-mono">{x.model}</span>{" "}
              <span className="font-mono tabular-nums">
                {x.supported} of {x.supported + x.caught}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-xs text-muted-foreground">none yet</span>
      ),
  },
];

/** What the record on another system in the post is to decide, and how far it is from it. */
function namedSystemNeeds(rows: readonly RealErrorSummary[]): string {
  const r = rows.find((x) => x.kind === "named_system");
  const more = r ? decidedStillNeeded(r.supported + r.caught, r.supported) : 0;
  return more > 0
    ? `${more} more ${more === 1 ? "post" : "posts"} without a mistake would bring it there.`
    : "It is there now.";
}

export function RealErrorControls({ rows }: { rows: readonly RealErrorSummary[] }) {
  if (!rows.length) return null;
  return (
    <section className="mt-6" aria-labelledby="real-error-controls">
      <h3 id="real-error-controls" className="text-sm font-medium">
        Errors real claims have
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Harder controls: the figure is in the post, but it does not mean what the claim says.
        Measured only. They change no vote: they show how often the reader falls for such errors,
        which the controls above do not. The shares count posts, since two answers about one post
        are one case. At most {REAL_ERROR_ENOUGH.named_system} answers are asked for about another
        system and {REAL_ERROR_ENOUGH.one_off} for each of the others, fewer where the verified
        claims do not give as many.
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        The reader&apos;s vote does not confirm a figure whose sentence names another system. For
        that the record on another system in the post must be at most 5 % with 95 % confidence, and
        two readers who do not know the verdict must have found such figures to be the system&apos;s
        own, which they had on 30 December 2026. {namedSystemNeeds(rows)} It does not open by
        itself: that part is not built.
      </p>
      <div className="mt-3">
        <DataTable
          bare
          label="Second reader on errors real claims have"
          cardLayout="grid"
          tableFrom="3xl"
          columns={columns}
          rows={[...rows]}
          rowKey={(r) => r.kind}
        />
      </div>
    </section>
  );
}

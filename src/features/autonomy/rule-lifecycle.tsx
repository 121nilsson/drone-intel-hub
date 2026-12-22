import { Link } from "@tanstack/react-router";
import type { AutonomyStatus } from "@/shared/infra/evaluation/rule-sandbox.server";
import { DataTable } from "@/shared/ui/data-table";
import { EmptyNote, Panel } from "@/shared/ui/primitives";
import { ruleTracks, shadowDays, type RuleState, type RuleTrack } from "./ledger-view";

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

const STATE_TEXT: Record<RuleState, string> = {
  shadow: "In shadow",
  live: "Live",
  stopped: "Stopped",
};
const STATE_FILL: Record<RuleState, string> = {
  shadow: "bg-muted-foreground/40",
  live: "bg-primary",
  stopped: "bg-destructive",
};

const clamp = (n: number) => Math.min(100, Math.max(0, n));

/**
 * Each generated rule's way into use, one track per rule: in shadow on unseen reports, then live,
 * or stopped. Drawn over the span the recent decisions cover, up to now.
 */
export function RuleLifecycle({
  rules,
  now = new Date(),
}: {
  rules: AutonomyStatus | null;
  now?: Date;
}) {
  const tracks = rules ? ruleTracks(rules.recent) : [];
  const nowIso = now.toISOString();
  const from = tracks.map((t) => t.segments[0]!.from).sort()[0];
  const span = from ? Math.max(1, Date.parse(nowIso) - Date.parse(from)) : 1;
  const at = (iso: string) => clamp(((Date.parse(iso) - Date.parse(from ?? nowIso)) / span) * 100);
  const mid = from ? new Date(Date.parse(from) + span / 2).toISOString() : undefined;
  const allAutonomous =
    Boolean(rules?.recent.length) && rules!.recent.every((r) => r.actor === "autonomous");

  return (
    <Panel
      title="Rule lifecycle"
      right={
        rules ? (
          <span className="text-sm text-muted-foreground">
            Auto-promotion{" "}
            <span className="font-medium text-foreground">{rules.autopromote ? "on" : "off"}</span>
          </span>
        ) : undefined
      }
    >
      <p className="max-w-3xl text-sm text-muted-foreground">
        A generated extraction rule runs in shadow on unseen reports first, and goes live only above
        the precision and trust bars. It is measured on the same machinery as{" "}
        <Link to="/evaluation" className="text-primary hover:underline">
          Evaluation
        </Link>
        .
      </p>
      {tracks.length && from && mid ? (
        <>
          <p className="mt-3 text-xs text-muted-foreground">
            From the last {rules!.recent.length} rule decisions, so an older step of a rule may not
            show
          </p>
          <div className="mt-3">
            <DataTable
              bare
              tableFrom="4xl"
              label="Rule lifecycle"
              rows={tracks}
              rowKey={(t) => t.ruleId}
              columns={[
                {
                  id: "rule",
                  header: "Rule",
                  width: "9rem",
                  cell: (t) => (
                    <span className="font-mono text-[13px]" title={t.ruleId}>
                      {t.short}
                    </span>
                  ),
                },
                {
                  id: "kind",
                  header: "Kind",
                  inCard: "aside",
                  width: "8rem",
                  cell: (t) => <span className="text-muted-foreground">{t.kind ?? "Rule"}</span>,
                },
                {
                  id: "track",
                  header: <Axis from={from} mid={mid} />,
                  inCard: "line",
                  cell: (t) => <Track t={t} at={at} nowIso={nowIso} />,
                  // A card has no header, and a bar without its dates says nothing.
                  cardCell: (t) => (
                    <>
                      <Track t={t} at={at} nowIso={nowIso} />
                      <span className="mt-1 block font-mono text-2xs text-muted-foreground">
                        <Axis from={from} mid={mid} />
                      </span>
                    </>
                  ),
                },
                {
                  id: "state",
                  header: "Now",
                  width: "14rem",
                  cell: (t) => (
                    <span className="block min-w-0">
                      <span className="font-medium">{STATE_TEXT[t.state]}</span>
                      <span className="text-muted-foreground"> since {shortDate(t.last.at)}</span>
                      {t.last.actor !== "autonomous" && (
                        <span className="block text-xs text-muted-foreground">
                          By {t.last.actor}
                        </span>
                      )}
                      {t.last.note && (
                        <span
                          className="block truncate text-xs text-muted-foreground"
                          title={t.last.note}
                        >
                          {t.last.note}
                        </span>
                      )}
                    </span>
                  ),
                },
                {
                  id: "shadow",
                  header: "In shadow",
                  width: "6rem",
                  align: "right",
                  cell: (t) => {
                    const d = shadowDays(t, nowIso);
                    return (
                      <span className="font-mono tabular-nums">
                        {d === undefined ? "–" : `${d} d`}
                      </span>
                    );
                  },
                },
              ]}
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
            {(Object.keys(STATE_TEXT) as RuleState[]).map((s) => (
              <span key={s} className="flex items-center gap-2">
                <span className={`h-2 w-4 rounded-sm ${STATE_FILL[s]}`} />
                {STATE_TEXT[s]}
              </span>
            ))}
            {allAutonomous && <span>Every decision here was made with no person involved</span>}
          </div>
        </>
      ) : (
        <div className="mt-3">
          <EmptyNote>No rule decisions recorded</EmptyNote>
        </div>
      )}
    </Panel>
  );
}

/** The dates the track runs between. */
function Axis({ from, mid }: { from: string; mid: string }) {
  return (
    <span className="relative block h-4 min-w-48 normal-case tracking-normal">
      <span className="absolute left-0">{shortDate(from)}</span>
      <span className="absolute left-1/2 -translate-x-1/2">{shortDate(mid)}</span>
      <span className="absolute right-0">Now</span>
    </span>
  );
}

function Track({ t, at, nowIso }: { t: RuleTrack; at: (iso: string) => number; nowIso: string }) {
  return (
    <div
      role="img"
      aria-label={t.segments
        .map((s) => `${STATE_TEXT[s.state]} from ${shortDate(s.from)}`)
        .join(", ")}
      className="relative h-2 rounded-sm bg-secondary"
    >
      {t.segments.map((s) => {
        const left = at(s.from);
        if (s.state === "stopped") {
          return (
            <div
              key={s.from}
              className={`absolute inset-y-0 w-1 -translate-x-1/2 ${STATE_FILL.stopped}`}
              style={{ left: `${left}%` }}
            />
          );
        }
        return (
          <div
            key={s.from}
            className={`absolute inset-y-0 ${STATE_FILL[s.state]}`}
            style={{ left: `${left}%`, width: `${Math.max(0, at(s.to ?? nowIso) - left)}%` }}
          />
        );
      })}
    </div>
  );
}

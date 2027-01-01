import { useEffect, useMemo, useState } from "react";
import {
  useDispatches,
  useDrones,
  useQueueCandidates,
  useQueueStatus,
  useServices,
  useSettledFacts,
  useSystemNames,
} from "@/shared/infra/use-services";
import {
  QUEUE_STANDINGS,
  queueStandings,
  withRevivable,
  type QueueStandingKind,
} from "@/entities/drone/queue-standing";
import { setAsideOf, stillSetAside } from "@/entities/drone/settled-facts";
import { fetchSwitches } from "@/shared/infra/autonomy/switches.functions";
import { QueueBreakdown } from "./queue-breakdown";
import { SetAsideSection } from "./set-aside";
import {
  Btn,
  EmptyNote,
  Eyebrow,
  Loading,
  PageFigures,
  PageTitle,
  Panel,
} from "@/shared/ui/primitives";
import type { Candidate, NameOf } from "@/entities/drone/types";
import { evidencePhotos } from "@/entities/media/types";
import { ageInDays, ageText, likelySystem, outletsReporting } from "./candidate-facts";
import { CandidateRow } from "./candidate-row";
import { flowFigures } from "./flow-figures";
import { OutcomesPanel } from "./outcomes-panel";
import { PasteDispatch } from "./paste-dispatch";
import { useQueueFlow } from "./use-queue-flow";
import { groupByStanding } from "./queue-plan";
import { groupUnresolvedFamilies, pageQueue } from "./intake-queue";
import { INTAKE_PAGE_SIZE } from "./intake-search";

/**
 * The names a family group is titled by. Several candidates from one report are named by their
 * own names; a single multi-system candidate is named by the systems it contains, since its own
 * name is only one of them.
 */
function familyNames(family: readonly Candidate[]): string[] {
  const only = family.length === 1 ? family[0] : undefined;
  const systems = only?.extraction.systems ?? [];
  if (only && systems.length > 1) return systems.map((s) => s.name);
  return family.map((c) => c.extraction.name ?? "Unnamed system");
}

/** How the systems of a family group relate, as the report has it. */
function familyRelation(family: readonly Candidate[], nameOf: NameOf): string {
  const bases = family.flatMap((c) =>
    (c.extraction.systems ?? []).flatMap((s) =>
      s.variantOf ? [nameOf({ id: s.variantOf, name: s.variantOf })] : [],
    ),
  );
  return bases.length
    ? `Reported as a variant of ${[...new Set(bases)].join(" and ")}`
    : "Named together in one report";
}

export function IntakePage({
  initialStanding,
  draft,
  draftSource,
  pasting,
  onPasteClosed,
  page = 1,
  onPageChange,
}: {
  initialStanding?: string | undefined;
  draft?: string | undefined;
  draftSource?: string | undefined;
  /** The address asks for the form to be open: the Ingest button in the header. */
  pasting?: boolean | undefined;
  onPasteClosed?: (() => void) | undefined;
  /** The queue's page, from the URL; each page reveals one more block of pending candidates. */
  page?: number;
  onPageChange: (page: number) => void;
}) {
  const svc = useServices();
  const status = useQueueStatus();
  // The ones that wait, and what the far more numerous settled ones say about them.
  const candidates = useQueueCandidates();
  const settled = useSettledFacts();
  const visible = page * INTAKE_PAGE_SIZE;
  const dispatches = useDispatches();
  const flow = useQueueFlow();
  // Memoised on the list itself: a fresh array every render would defeat every memo below.
  const allPending = useMemo(() => candidates.filter((c) => c.status === "pending"), [candidates]);

  // Why each pending candidate is still here (queue-standing.ts, the rules the sync acts on). The
  // catalogue is the stored list, merge redirects included; the hook only re-renders on a change.
  useDrones();
  const stored = svc.drones.list();
  const names = useSystemNames();
  // The queue drain switch, read from the server. Unknown (the call failed, or has not come back)
  // reads as on, the wording the page had before it could ask.
  const [drainOn, setDrainOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetchSwitches().then(
      (r) => live && setDrainOn(r.switches.find((x) => x.name === "queue_drain")?.on ?? null),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  // One clock for the standings and for the dates the rows print.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the clock is re-read when the data changes
  const now = useMemo(() => Date.now(), [candidates, settled, dispatches, stored, drainOn]);
  const standings = useMemo(() => {
    const posts = new Map(dispatches.map((x) => [x.id, x]));
    return queueStandings({
      candidates,
      settled: settled ?? undefined,
      drones: stored,
      nameOf: names.of,
      now,
      drain: drainOn !== false,
      posts: (id) => {
        const x = posts.get(id);
        if (!x) return undefined;
        return {
          hasText: x.status === "processed" && !!x.text.trim(),
          handedBack: !!x.unreviewedHandBackAt,
          queued: x.status === "pending" || x.reanalyze === true,
          photos: evidencePhotos(x.media),
          publishedAt: x.publishedAt,
        };
      },
    });
  }, [candidates, settled, dispatches, stored, drainOn, now, names.of]);
  const byId = useMemo(() => new Map(stored.map((d) => [d.id, d])), [stored]);
  const outletsOf = useMemo(
    () => outletsReporting(withRevivable(candidates, settled)),
    [candidates, settled],
  );
  const setAside = useMemo(
    () => (settled ? stillSetAside(settled.setAside, candidates) : setAsideOf(candidates)),
    [candidates, settled],
  );
  const oldest = useMemo(
    () => allPending.reduce((most, c) => Math.max(most, ageInDays(c, now)), 0),
    [allPending, now],
  );
  const groups = useMemo(
    () => groupByStanding(allPending, standings, now),
    [allPending, standings, now],
  );
  // Closed to begin with: the page leads with what the system is waiting for, and only the group
  // an analyst opens renders its candidates.
  const [openStanding, setOpenStanding] = useState<QueueStandingKind | null>(
    QUEUE_STANDINGS.find((k) => k === initialStanding) ?? null,
  );
  const pending = useMemo(
    () => groups.find((g) => g.standing === openStanding)?.candidates ?? [],
    [groups, openStanding],
  );

  // Queue candidates that came from the same report are often the same base/variant family split
  // during multi-system extraction. Group them so an analyst can resolve one against the other.
  const unresolvedFamilies = useMemo(() => groupUnresolvedFamilies(pending), [pending]);
  const familyCandidateIds = useMemo(
    () => new Set(unresolvedFamilies.flat().map((c) => c.id)),
    [unresolvedFamilies],
  );
  const ungroupedPending = useMemo(
    () => pending.filter((c) => !familyCandidateIds.has(c.id)),
    [pending, familyCandidateIds],
  );

  const standingProp = (id: string) => {
    const standing = standings.get(id);
    return standing ? { standing } : {};
  };

  // Families and single candidates share one page, so "Show 20 more" reveals at most 20 items.
  const queueItems = unresolvedFamilies.length + ungroupedPending.length;
  const shown = useMemo(
    () => pageQueue(unresolvedFamilies, ungroupedPending, visible),
    [unresolvedFamilies, ungroupedPending, visible],
  );

  if (status === "failed")
    return (
      <EmptyNote>
        The queue could not be read from the storage. Nothing is lost: reload the page to try again.
      </EmptyNote>
    );
  if (status === "loading") return <Loading label="Loading queue…" />;

  const figures = flow.status === "ok" ? flowFigures(flow.days) : null;
  const perDay = (n: number | undefined) =>
    n === undefined ? (flow.status === "loading" ? "…" : "–") : n.toLocaleString("en-US");

  return (
    <div className="space-y-6">
      <PageTitle
        subtitle="Names and figures the rules could not settle at once, and what settles them"
        aside={
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <PageFigures
              items={[
                { label: "Waiting", value: allPending.length.toLocaleString("en-US") },
                { label: "In per day", value: perDay(figures?.inPerDay) },
                { label: "Out per day", value: perDay(figures?.outPerDay) },
                { label: "Oldest", value: allPending.length ? ageText(oldest) : "–" },
              ]}
            />
            <PasteDispatch
              draft={draft}
              draftSource={draftSource}
              openNow={pasting}
              onClosed={onPasteClosed}
            />
          </div>
        }
      >
        Queue
      </PageTitle>
      <OutcomesPanel flow={flow.status} figures={figures} />
      <Panel title="What it is waiting for">
        <p className="mb-3 text-sm text-muted-foreground">
          The rules work the queue. Each group says what settles it and when. Deciding one yourself
          is an override, never a step it waits for.
        </p>
        {drainOn === false && (
          <p className="mb-3 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
            The queue drain is switched off: nothing below is set aside automatically.
          </p>
        )}
        <QueueBreakdown
          groups={groups}
          open={openStanding}
          now={now}
          onToggle={(s) => {
            setOpenStanding(s);
            // Each group starts from its first page.
            if (page > 1) onPageChange(1);
          }}
        >
          {() => (
            <div className="space-y-2">
              {shown.families.length > 0 && (
                <div className="mb-4 space-y-2">
                  <Eyebrow>Unresolved variant families</Eyebrow>
                  {shown.families.map((family) => (
                    <div
                      key={family.map((c) => c.id).join(":")}
                      className="space-y-2 rounded-md border border-border p-2.5"
                    >
                      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <span className="text-sm font-medium text-foreground">
                          {familyNames(family).join(" / ")}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {familyRelation(family, names.of)}
                        </span>
                      </p>
                      <ul className="space-y-1.5">
                        {family.map((c) => (
                          <CandidateRow
                            key={c.id}
                            c={c}
                            now={now}
                            system={likelySystem(c, byId)}
                            outlets={outletsOf(c)}
                            {...standingProp(c.id)}
                          />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              <ul className="space-y-1.5">
                {shown.singles.map((c) => (
                  <CandidateRow
                    key={c.id}
                    c={c}
                    now={now}
                    system={likelySystem(c, byId)}
                    outlets={outletsOf(c)}
                    {...standingProp(c.id)}
                  />
                ))}
              </ul>
              {/* One shared page across both lists, so a backlog of multi-system reports cannot
                  push the rest of the group out of reach. */}
              {shown.hiddenRemaining > 0 && (
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <Btn variant="ghost" onClick={() => onPageChange(page + 1)}>
                    Show {Math.min(INTAKE_PAGE_SIZE, shown.hiddenRemaining)} more
                  </Btn>
                  <span className="text-xs text-muted-foreground">
                    Showing {shown.shownCount} of {queueItems}, a family counts as one
                  </span>
                </div>
              )}
            </div>
          )}
        </QueueBreakdown>
        {!allPending.length && <EmptyNote>Queue clear</EmptyNote>}
      </Panel>
      <SetAsideSection set={setAside} />
    </div>
  );
}

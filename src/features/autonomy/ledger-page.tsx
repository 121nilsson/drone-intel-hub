import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Btn, EmptyNote, PageFigures, PageTitle, Panel } from "@/shared/ui/primitives";
import { ExternalSourceLink } from "@/shared/ui/links";
import { ShareBar } from "@/shared/ui/share-bar";
import {
  fetchLedgerCounts,
  fetchLedgerFacets,
  fetchLedgerPage,
  undoMergedReport,
} from "@/shared/infra/autonomy/autonomy.functions";
import { undoGapSearch } from "@/shared/infra/sources/gap-collection.functions";
import {
  undoImageCopies,
  undoJunkFilterRun,
  undoJunkFilterVersion,
  undoKindCheckRun,
  undoKindCheckVersion,
  undoPeopleFilterRun,
  undoPeopleFilterVersion,
} from "@/shared/infra/media/media.functions";
import { restoreIncidentRun, undoIncidentRun } from "@/shared/infra/incidents/reader.functions";
import { forgetIncidents } from "@/shared/infra/incidents/use-incidents";
import { undoArchiveLook } from "@/shared/infra/ingest/archive-look.functions";
import { undoDatedPages } from "@/shared/infra/ingest/page-dates.functions";
import { undoMakerQuote } from "@/shared/infra/identity/maker-quotes.functions";
import { releaseFigureKind } from "@/shared/infra/verification/figure-kind.functions";
import { releaseReaderHold } from "@/shared/infra/verification/reader-hold.functions";
import { fetchAutonomy } from "@/shared/infra/evaluation/evaluation.functions";
import { useDrones, useSources, useSystemNames } from "@/shared/infra/use-services";
import type { LedgerFacets, LedgerState } from "@/shared/contracts/ledger-repo";
import { HEARTBEAT_EVENT_KINDS } from "@/shared/contracts/verification";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { AutonomyStatus } from "@/shared/infra/evaluation/rule-sandbox.server";
import { EVENT_CATEGORIES, eventCategory, eventLabel } from "./event-labels";
import { changeOf, feedIdOf, reasonParts, sourceOf } from "./ledger-change";
import { LedgerFilters } from "./ledger-filters";
import {
  clockTime,
  whenText,
  coverageOf,
  groupByDay,
  reasonText,
  shortId,
  subjectOf,
  type Coverage,
  type LedgerLine,
} from "./ledger-view";
import { RuleLifecycle } from "./rule-lifecycle";
import { ReleasePathHold } from "./release-path-hold";
import { TakeBack } from "@/shared/ui/take-back";
import { TakeBackExternalAnswer } from "./take-back-external-answer";
import { PutBackRelation } from "./put-back-relation";
import { RepairRemoved } from "./repair-removed";
import { RepairRestored } from "./repair-restored";
import { repairRemovals, repairRestored } from "./repair-removals";

/**
 * Every decision the system made on its own. The filter is a URL state so a link, for example from a
 * dossier, opens the ledger already narrowed. Totals come from the whole table, never from the rows
 * loaded so far. Runs that changed nothing are left out and counted per day, unless asked for.
 */

const PAGE_SIZE = 50;

/** Incidents this browser already holds are from before the change, so they are read again. */
async function changeIncidents<T extends { withdrawn: boolean }>(
  run: () => Promise<T>,
): Promise<T> {
  const r = await run();
  if (r.withdrawn) forgetIncidents();
  return r;
}

const OTHER = "Other";

export interface LedgerFilter {
  kind?: string | undefined;
  target?: string | undefined;
  loop?: string | undefined;
  state?: LedgerState | undefined;
  /** Also show the runs that changed nothing. */
  runs?: boolean | undefined;
}

const isHeartbeat = (kind: string | undefined) =>
  !!kind && (HEARTBEAT_EVENT_KINDS as readonly string[]).includes(kind);

const categoryOf = (kind: string): string => eventCategory(kind) ?? OTHER;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fmt = (n: number) => n.toLocaleString("en-US");

export function LedgerPage({
  kind,
  target,
  loop,
  state,
  runs = false,
  onChange,
  extra,
}: LedgerFilter & {
  onChange: (next: LedgerFilter) => void;
  /** A last section another feature supplies from the route. */
  extra?: ReactNode;
}) {
  const filter: LedgerFilter = { kind, target, loop, state, runs };
  // Asking for a kind of run by name asks to see its runs.
  const changesOnly = !runs && !isHeartbeat(kind);
  const drones = useDrones();
  const names = useSystemNames();
  const targetEntry = target ? drones.find((d) => d.id === target) : undefined;
  const targetName = targetEntry && names.of(targetEntry);
  const [facets, setFacets] = useState<LedgerFacets | null>(null);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [events, setEvents] = useState<AutonomyEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(kind ? categoryOf(kind) : null);
  const [rules, setRules] = useState<AutonomyStatus | null>(null);
  const [fold, setFold] = useState(true);
  const latest = useRef(0);

  // A link that opens the page on a kind also opens that kind's category.
  useEffect(() => {
    if (kind) setCategory(categoryOf(kind));
  }, [kind]);

  const kindsInCategory = useMemo(() => {
    if (!category || !counts) return [];
    return Object.keys(counts)
      .filter((k) => categoryOf(k) === category)
      .sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0));
  }, [category, counts]);

  const categoryTotals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const [k, n] of Object.entries(counts ?? {})) {
      totals.set(categoryOf(k), (totals.get(categoryOf(k)) ?? 0) + n);
    }
    return totals;
  }, [counts]);
  const allTotal = [...categoryTotals.values()].reduce((s, n) => s + n, 0);

  // Keyed by its content: the counts arriving must not refetch a list that is already right.
  const actionsKey = kind ? kind : category && counts ? kindsInCategory.join(",") : "";
  const actions = useMemo(() => (actionsKey ? actionsKey.split(",") : undefined), [actionsKey]);

  // A kind of decision with no row under the other filters: asked without kinds, the server would
  // answer with every other kind's.
  const none = !kind && !!category && !!counts && !kindsInCategory.length;

  const load = useCallback(
    (before: string | null) => {
      const mine = ++latest.current;
      if (none) {
        setEvents([]);
        setCursor(null);
        setError(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      fetchLedgerPage({
        data: {
          ...(actions ? { actions } : {}),
          ...(target ? { target } : {}),
          ...(loop ? { loop } : {}),
          ...(state ? { state } : {}),
          ...(changesOnly ? { changesOnly } : {}),
          ...(before ? { before } : {}),
          limit: PAGE_SIZE,
        },
      })
        .then((page) => {
          if (mine !== latest.current) return;
          setEvents((prev) => (before ? [...prev, ...page.events] : page.events));
          setCursor(page.nextCursor);
        })
        .catch((e) => {
          if (mine === latest.current) setError(message(e));
        })
        .finally(() => {
          if (mine === latest.current) setLoading(false);
        });
    },
    [actions, target, loop, state, changesOnly, none],
  );

  // Totals follow every filter but the kind: the list shows what each kind would give.
  useEffect(() => {
    let live = true;
    setCounts(null);
    fetchLedgerCounts({
      data: {
        ...(target ? { target } : {}),
        ...(loop ? { loop } : {}),
        ...(state ? { state } : {}),
        ...(changesOnly ? { changesOnly } : {}),
      },
    })
      .then((c) => live && setCounts(c))
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [target, loop, state, changesOnly]);

  // The page stands without them: only the loop list and the runs per day are missing then.
  useEffect(() => {
    let live = true;
    fetchLedgerFacets({
      data: {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(target ? { target } : {}),
      },
    })
      .then((f) => live && setFacets(f))
      .catch(() => live && setFacets(null));
    return () => {
      live = false;
    };
  }, [target]);

  // A category is only a list of kinds once the counts are in; wait for them.
  const ready = !category || Boolean(kind) || Boolean(counts);
  useEffect(() => {
    if (ready) load(null);
  }, [load, ready]);

  useEffect(() => {
    fetchAutonomy()
      .then(setRules)
      .catch(() => {});
  }, []);

  const pickCategory = (c: string | null) => {
    setCategory(c);
    if (kind) onChange({ ...filter, kind: undefined });
  };

  const categories = [
    ...EVENT_CATEGORIES.filter((c) => categoryTotals.has(c)),
    ...(categoryTotals.has(OTHER) ? [OTHER] : []),
  ].sort((a, b) => (categoryTotals.get(b) ?? 0) - (categoryTotals.get(a) ?? 0));
  const filtered = Boolean(kind || category || target || loop || state);
  // Keyed on the day too, so "Today" moves on past midnight.
  const today = new Date().toDateString();
  // The runs per day are over the whole ledger, so they are shown only beside the whole ledger.
  const quietDays = changesOnly && !category && !loop && !state ? facets?.quietDays : undefined;
  const days = useMemo(
    () => groupByDay(events, fold, new Date(today), loading ? {} : quietDays, !!cursor),
    [events, fold, today, loading, quietDays, cursor],
  );
  const quietAll = Object.values(facets?.quietDays ?? {}).reduce((s, n) => s + n, 0);
  const lead = categories[0];
  const leadShare = lead && allTotal ? (categoryTotals.get(lead) ?? 0) / allTotal : 0;

  return (
    <div className="space-y-6">
      <PageTitle
        subtitle="Every decision the system made on its own, kept for good. Only heartbeats, which say a loop ran, are pruned"
        aside={
          counts ? (
            <PageFigures
              items={[
                { label: runs ? "Decisions and runs" : "Decisions", value: fmt(allTotal) },
                ...(!filtered && events[0]
                  ? [{ label: "Last decision", value: whenText(events[0].at) }]
                  : []),
              ]}
            />
          ) : undefined
        }
      >
        Ledger
      </PageTitle>

      <div className="flex flex-wrap items-start gap-6">
        <aside
          aria-label="Kind of decision"
          className="min-w-0 flex-[1_1_15rem] rounded-lg border border-border bg-card p-3 shadow-xs lg:max-w-72"
        >
          <div className="mx-2.5 mt-1 mb-4">
            <LedgerFilters
              state={state}
              loop={loop}
              target={target}
              loops={facets?.loops}
              onState={(s) => onChange({ ...filter, state: s })}
              onLoop={(l) => onChange({ ...filter, loop: l })}
              onTarget={(t) => onChange({ ...filter, target: t })}
            />
          </div>
          <p className="mx-2.5 mb-2 text-sm text-muted-foreground">Kind of decision</p>
          {counts ? (
            <ul className="space-y-0.5">
              <li>
                <CategoryButton
                  picked={!category}
                  onClick={() => pickCategory(null)}
                  label="All"
                  count={fmt(allTotal)}
                />
              </li>
              {categories.map((c) => (
                <li key={c}>
                  <CategoryButton
                    picked={category === c && (!kind || kindsInCategory.length < 2)}
                    {...(kindsInCategory.length > 1 || category !== c
                      ? { open: category === c }
                      : {})}
                    onClick={() => pickCategory(category === c && !kind ? null : c)}
                    label={c}
                    count={fmt(categoryTotals.get(c) ?? 0)}
                  />
                  {category === c && kindsInCategory.length > 1 && (
                    <ul className="mt-0.5 mb-1 ml-3 space-y-0.5 border-l border-border pl-2">
                      {kindsInCategory.map((k) => (
                        <li key={k}>
                          <CategoryButton
                            small
                            picked={kind === k}
                            onClick={() =>
                              onChange({ ...filter, kind: kind === k ? undefined : k })
                            }
                            label={eventLabel(k)}
                            count={fmt(counts[k] ?? 0)}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mx-2.5 text-sm text-muted-foreground">
              {error ? "The counts could not be read" : "Counting…"}
            </p>
          )}
          {counts && allTotal > 0 && (
            <div className="mx-2.5 mt-4 space-y-2">
              <ShareBar
                parts={categories.map((c) => ({ key: c, value: categoryTotals.get(c) ?? 0 }))}
                picked={category}
                label={categories.map((c) => `${c} ${categoryTotals.get(c) ?? 0}`).join(", ")}
              />
              {lead && (
                <p className="text-xs text-muted-foreground">
                  {lead} is the largest share, {Math.round(leadShare * 100)}% of{" "}
                  {target || loop || state ? "these" : "all"} decisions
                </p>
              )}
            </div>
          )}
          <div className="mt-3 space-y-2 border-t border-border px-2.5 pt-3">
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={!changesOnly}
                disabled={isHeartbeat(kind)}
                onChange={(e) => onChange({ ...filter, runs: e.target.checked })}
                className="accent-primary"
              />
              <span>
                Show runs without a decision of their own
                {quietAll > 0 && !loop ? ` (${fmt(quietAll)})` : ""}
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={fold}
                onChange={(e) => setFold(e.target.checked)}
                className="accent-primary"
              />
              Fold repeats into one line
            </label>
          </div>
        </aside>

        <Panel
          className="flex-[999_1_40rem]"
          contentClassName="p-0"
          title="Decisions, newest first"
          right={
            <span className="text-sm text-muted-foreground">
              {events.length && counts
                ? `${fmt(events.length)} of ${fmt(kind ? (counts[kind] ?? 0) : category ? (categoryTotals.get(category) ?? 0) : allTotal)} loaded, times are local`
                : null}
            </span>
          }
        >
          {target && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-(--panel-pad) py-2.5 text-sm text-muted-foreground">
              Only decisions about
              <span className="text-foreground">{targetName ?? target}</span>
              <Btn
                size="sm"
                variant="ghost"
                onClick={() => onChange({ ...filter, target: undefined })}
              >
                Show all
              </Btn>
            </div>
          )}

          {error && (
            <p role="alert" className="px-(--panel-pad) py-3 text-sm text-destructive">
              The ledger could not be read: {error}
            </p>
          )}

          {events.length === 0 && !loading && !error && (
            <div className="p-(--panel-pad)">
              <EmptyNote>
                {filtered
                  ? "No decisions match this filter"
                  : "No decisions recorded yet. Each loop adds one line per decision: the catalogue is the state, this is its history."}
              </EmptyNote>
            </div>
          )}
          {days.map((d) => (
            <section key={d.key} aria-labelledby={`day-${d.key}`}>
              <h3
                id={`day-${d.key}`}
                className="sticky top-(--app-header-height) z-[1] flex flex-wrap items-baseline justify-between gap-x-4 border-b border-border bg-secondary px-(--panel-pad) py-2.5 text-sm font-medium"
              >
                {d.label}
                {d.quiet > 0 && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {fmt(d.quiet)} {d.quiet === 1 ? "run" : "runs"} without a decision of their own
                  </span>
                )}
              </h3>
              <ul>
                {d.lines.map((l) => (
                  <Line
                    key={l.type === "one" ? l.event.id : l.events[0]!.id}
                    line={l}
                    onReleased={() => load(null)}
                  />
                ))}
              </ul>
            </section>
          ))}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-(--panel-pad) py-3">
            {loading ? (
              <span className="text-sm text-muted-foreground">Loading…</span>
            ) : cursor ? (
              <Btn size="sm" variant="ghost" onClick={() => load(cursor)}>
                Load older decisions
              </Btn>
            ) : events.length ? (
              <span className="text-sm text-muted-foreground">No older decisions</span>
            ) : null}
          </div>
        </Panel>
      </div>

      <RuleLifecycle rules={rules} />
      {extra}
    </div>
  );
}

function CategoryButton({
  picked,
  open,
  small,
  onClick,
  label,
  count,
}: {
  picked: boolean;
  open?: boolean;
  small?: boolean;
  onClick: () => void;
  label: string;
  count: string;
}) {
  return (
    <Btn
      variant="ghost"
      size="sm"
      aria-pressed={picked}
      {...(open !== undefined ? { "aria-expanded": open } : {})}
      onClick={onClick}
      className={cn(
        "h-auto w-full items-start justify-between gap-3 border-transparent px-2.5 text-left font-normal whitespace-normal",
        small ? "py-1 text-[13px]" : "py-1.5 text-sm",
        picked && "bg-selected font-medium text-foreground ring-1 ring-border ring-inset",
      )}
    >
      <span className="min-w-0 flex-1 break-words">{label}</span>{" "}
      {/* The count never shrinks, so a long label wraps instead of breaking the figure apart. */}
      <span
        className={cn(
          "shrink-0 font-mono whitespace-nowrap tabular-nums",
          !picked && "text-muted-foreground",
        )}
      >
        {count}
      </span>
    </Btn>
  );
}

/** What the row changed, before and after. A row that stores no change shows none. */
function Change({ event }: { event: AutonomyEvent }) {
  const change = changeOf(event);
  if (!change) return null;
  return (
    <p className="mt-0.5 text-[13px] [overflow-wrap:anywhere]">
      {change.from !== undefined && (
        <>
          <span className="text-muted-foreground">{change.from}</span>
          <span aria-label="became" className="mx-1.5 text-muted-foreground">
            →
          </span>
        </>
      )}
      <span>{change.to}</span>
    </p>
  );
}

/** The reason in words, a source in it as a link by its name, and the source the row rests on. */
function Reason({ event, text }: { event: AutonomyEvent; text: string | undefined }) {
  const parts = text ? reasonParts(text) : [];
  const source = sourceOf(event);
  const named = parts.some((p) => typeof p !== "string");
  if (!parts.length && !source) return null;
  return (
    <p className="mt-0.5 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
      {parts.map((p, i) =>
        typeof p === "string" ? (
          p
        ) : (
          <ExternalSourceLink key={i} href={p.url}>
            {p.name}
          </ExternalSourceLink>
        ),
      )}
      {source && !named && (
        <>
          {parts.length ? ". Source: " : "Source: "}
          <ExternalSourceLink href={source.url}>{source.name}</ExternalSourceLink>
        </>
      )}
    </p>
  );
}

const ROW =
  "grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-4 gap-y-1 border-b border-border px-(--panel-pad) py-3 last:border-b-0 sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,12.5rem)]";

function Line({ line, onReleased }: { line: LedgerLine; onReleased: () => void }) {
  if (line.type === "fold") {
    const first = line.events[0]!;
    return (
      <li className={ROW}>
        <time
          dateTime={first.at}
          className="font-mono text-[13px] text-muted-foreground tabular-nums"
        >
          {clockTime(first.at)}
        </time>
        <div className="min-w-0">
          <p className="text-sm">
            <span className="font-medium">{eventLabel(first.action)}</span>{" "}
            <span className="font-mono text-muted-foreground tabular-nums">
              × {line.events.length}
            </span>
          </p>
          <Change event={first} />
          {reasonText(first) && (
            <p className="mt-0.5 text-[13px] text-muted-foreground">Each: {reasonText(first)}</p>
          )}
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {line.events.map((e, i) => {
              const s = subjectOf(e);
              return (
                <span key={e.id}>
                  {i > 0 && ", "}
                  {s.droneId ? (
                    <Link
                      to="/systems/$id"
                      params={{ id: s.droneId }}
                      className="text-foreground hover:text-primary hover:underline"
                    >
                      {s.name}
                    </Link>
                  ) : (
                    s.name
                  )}
                </span>
              );
            })}
          </p>
        </div>
        <Actor event={first} />
      </li>
    );
  }

  return <One e={line.event} onReleased={onReleased} />;
}

function One({ e, onReleased }: { e: AutonomyEvent; onReleased: () => void }) {
  const sources = useSources();
  const s = subjectOf(e);
  const reason = reasonText(e);
  const coverage = coverageOf(e);
  const feedId = feedIdOf(e);
  const feed = feedId ? sources.find((x) => x.id === feedId)?.name : undefined;
  return (
    <li className={cn(ROW, coverage && "bg-muted")}>
      <time dateTime={e.at} className="font-mono text-[13px] text-muted-foreground tabular-nums">
        {clockTime(e.at)}
      </time>
      <div className="min-w-0 space-y-2">
        <div>
          <p className="text-sm">
            <span className="font-medium">{eventLabel(e.action)}</span>{" "}
            {s.droneId ? (
              <Link
                to="/systems/$id"
                params={{ id: s.droneId }}
                className="text-primary hover:underline"
              >
                {s.name}
              </Link>
            ) : (
              <span className="text-muted-foreground">{s.name}</span>
            )}
            {s.otherDroneId && (
              <>
                <span className="text-muted-foreground"> and </span>
                <Link
                  to="/systems/$id"
                  params={{ id: s.otherDroneId }}
                  className="text-primary hover:underline"
                >
                  {s.otherDroneId}
                </Link>
              </>
            )}
            {s.field && <span className="text-muted-foreground"> {s.field}</span>}
            {feed ? (
              <span className="text-muted-foreground" title={s.id}>
                {e.targetCollection === "sources" ? ": " : " from "}
                {feed}
              </span>
            ) : (
              s.id && (
                <span className="font-mono text-[13px] text-muted-foreground" title={s.id}>
                  {" "}
                  {shortId(s.id)}
                </span>
              )
            )}
            {e.reversedBy && (
              <span className="ml-2 inline-flex items-center gap-1 text-[13px] text-warning">
                <Undo2 aria-hidden className="size-3.5" />
                Taken back
              </span>
            )}
          </p>
          {!coverage && <Change event={e} />}
          <Reason event={e} text={reason} />
        </div>
        {coverage && <CoverageBar {...coverage} />}
        {e.action === "catalog_repaired" && repairRemovals(e.before).length > 0 && (
          <RepairRemoved event={e} />
        )}
        {e.action === "catalog_repaired" && repairRestored(e.after).length > 0 && (
          <RepairRestored event={e} />
        )}
        {e.action === "verifier_path_held" && !e.reversedBy && (
          <ReleasePathHold rule={e.targetId} onDone={onReleased} />
        )}
        {e.action === "entailment_hold_applied" && !e.reversedBy && (
          <TakeBack
            question="Take the hold off this value? It is confirmed again, and is not held again unless the value or its report is read anew."
            taken="Taken back. The value is confirmed when a page is next opened."
            run={() => releaseReaderHold({ data: { target: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "figure_kind_held" && !e.reversedBy && (
          <TakeBack
            question="Take the hold off this value? It is confirmed again, and is not held again unless the value or its report is read anew."
            taken="Taken back. The value is confirmed when a page is next opened."
            run={() => releaseFigureKind({ data: { target: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "relation_auto_demoted" && !e.reversedBy && (
          <PutBackRelation target={e.targetId} />
        )}
        {e.action === "maker_quote_added" && !e.reversedBy && (
          <TakeBack
            question="Take this quote off the link? The link stays, and no quote is looked for again."
            taken="Taken back. The Links page shows it within two minutes."
            run={() => undoMakerQuote({ data: { target: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "archive_posts_requeued" && e.reversible && !e.reversedBy && (
          <TakeBack
            question="Give these posts the text they had before? They are read again on it, and their pages are not fetched another time."
            taken="Taken back. The next syncs read these posts again."
            run={() => undoArchiveLook({ data: { target: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "pages_dated" && !e.reversedBy && (
          <TakeBack
            question="Take these dates off the pages and the figures read from them? The pages are not asked for a date again."
            taken="Taken back. The figures show it within a minute."
            run={() => undoDatedPages({ data: { target: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "external_answer_added" && !e.reversedBy && (
          <TakeBackExternalAnswer id={e.targetId} onDone={onReleased} />
        )}
        {(e.action === "incidents_read" || e.action === "incidents_put_back") && !e.reversedBy && (
          <TakeBack
            question="Take back everything this run read? Its incidents leave the Events page and these posts are not read for incidents again."
            taken="Taken back. The incidents leave the Events page within a minute."
            run={() => changeIncidents(() => undoIncidentRun({ data: { target: e.targetId } }))}
            onDone={onReleased}
          />
        )}
        {e.action === "image_copies_found" && !e.reversedBy && (
          <TakeBack
            question="Take these matches apart? Each picture is a tile of its own again on the systems' pages, and these pairs are never matched again."
            taken="Taken back. The pictures are apart when a page is next opened."
            run={() => undoImageCopies({ data: { run: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "people_filter_set_aside" && !e.reversedBy && (
          <TakeBack
            label="Bring back"
            failed="Not brought back"
            question="Bring back the pictures this run set aside? They are shown on the systems' pages again, and the people filter leaves them alone from then on."
            taken="Brought back. The pictures are there when a page is next opened."
            run={() => undoPeopleFilterRun({ data: { run: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "people_filter_version_adopted" && !e.reversedBy && (
          <TakeBack
            question="Take this version out of use? The version it replaced acts again; when there is none, no picture is set aside until a better one is trained or one is put back in use on the Images page."
            taken="Taken out of use."
            run={() =>
              undoPeopleFilterVersion({
                data: { version: Number(e.targetId.replace("people-filter:", "")) },
              })
            }
            onDone={onReleased}
          />
        )}
        {e.action === "picture_kind_set_aside" && !e.reversedBy && (
          <TakeBack
            label="Bring back"
            failed="Not brought back"
            question="Bring back the pictures this run set aside? On those systems' pages they go back to where they were, which for a post that only mentions the system is apart, and the kind check leaves them alone there from then on."
            taken="Brought back. The pictures are there when a page is next opened."
            run={() => undoKindCheckRun({ data: { run: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "picture_kind_version_adopted" && !e.reversedBy && (
          <TakeBack
            question="Take this version of the kind check out of use? The version it replaced acts again; when there is none, no picture is set aside for its kind until a better one is trained."
            taken="Taken out of use."
            run={() =>
              undoKindCheckVersion({
                data: { version: Number(e.targetId.replace("picture-kind:", "")) },
              })
            }
            onDone={onReleased}
          />
        )}
        {e.action === "junk_filter_set_aside" && !e.reversedBy && (
          <TakeBack
            label="Bring back"
            failed="Not brought back"
            question="Bring back the pictures this run set aside? They are shown on the systems' pages again, and the junk filter leaves them alone from then on."
            taken="Brought back. The pictures are there when a page is next opened."
            run={() => undoJunkFilterRun({ data: { run: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "junk_filter_version_adopted" && !e.reversedBy && (
          <TakeBack
            question="Take this version of the junk filter out of use? The version it replaced acts again; when there is none, nothing is set aside as not relevant until a better one is trained."
            taken="Taken out of use."
            run={() =>
              undoJunkFilterVersion({
                data: { version: Number(e.targetId.replace("junk-filter:", "")) },
              })
            }
            onDone={onReleased}
          />
        )}
        {e.action === "incidents_withdrawn" && !e.reversedBy && (
          <TakeBack
            label="Put back"
            failed="Not put back"
            question="Put these readings back? Their incidents return to the Events page and the check after each run leaves them alone."
            taken="Put back. The incidents return to the Events page within a minute."
            run={() => changeIncidents(() => restoreIncidentRun({ data: { target: e.targetId } }))}
            onDone={onReleased}
          />
        )}
        {e.action === "gap_searched" && e.reversible && !e.reversedBy && (
          <TakeBack
            question="Take this search back? The figures, events, parts, contracts and queued names its pages gave are removed, and the pages are set aside. An entry a page created stays, and so may a maker or an operator only that page named. The same search is not made again for 60 days from it."
            taken="Taken back. The pages are set aside."
            run={() => undoGapSearch({ data: { targetId: e.targetId } })}
            onDone={onReleased}
          />
        )}
        {e.action === "candidate_auto_merged" && e.reversible && !e.reversedBy && (
          <TakeBack
            question="Take this report back out of the entry? What only it put there is removed, what another report or a person also states stays, and the report waits in the Queue and is not filed here again."
            taken="Taken back. The report is in the Queue."
            run={() => undoMergedReport({ data: { targetId: e.targetId } })}
            onDone={onReleased}
          />
        )}
      </div>
      <Actor event={e} />
    </li>
  );
}

function Actor({ event }: { event: AutonomyEvent }) {
  return (
    <p className="col-start-2 min-w-0 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere] sm:col-start-auto sm:text-right">
      {event.actor}
      {event.verdict && <span className="block">{event.verdict}</span>}
    </p>
  );
}

const PARTS = [
  { key: "verified", label: "Verified", fill: "bg-primary" },
  { key: "uncertain", label: "Uncertain", fill: "bg-muted-foreground/40" },
  { key: "rejected", label: "Rejected", fill: "bg-destructive" },
] as const satisfies readonly { key: keyof Coverage; label: string; fill: string }[];

/** A verification run's coverage, with the change from before it: a drop in verified shows. */
function CoverageBar({ after, before }: { after: Coverage; before?: Coverage }) {
  const total = after.verified + after.uncertain + after.rejected;
  if (!total) return null;
  const pct = (n: number) => `${(n / total) * 100}%`;
  const part = ({ label, key, fill }: (typeof PARTS)[number]) => {
    const from = before?.[key];
    const to = after[key];
    const delta = from === undefined ? 0 : to - from;
    return (
      <span key={key} className="inline-flex items-center gap-1.5">
        <span aria-hidden className={cn("h-2 w-2 rounded-sm", fill)} />
        {label}
        <span className="font-mono text-foreground tabular-nums">
          {from !== undefined && from !== to ? `${fmt(from)} → ${fmt(to)}` : fmt(to)}
        </span>
        {key === "verified" && delta < 0 && (
          <span className="ml-1 font-mono text-warning tabular-nums">−{fmt(-delta)}</span>
        )}
      </span>
    );
  };
  return (
    <div className="max-w-xl">
      <div
        role="img"
        aria-label={`After this run: ${after.verified} verified, ${after.uncertain} uncertain, ${after.rejected} rejected`}
        className="flex h-2.5 gap-0.5 overflow-hidden rounded-sm"
      >
        {PARTS.map((p) =>
          after[p.key] > 0 ? (
            <div key={p.key} className={p.fill} style={{ width: pct(after[p.key]) }} />
          ) : null,
        )}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        {PARTS.map(part)}
        {!before && <span>Catalogue after this run</span>}
      </p>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Btn, ListRow, PageTitle, Panel, Tag } from "@/shared/ui/primitives";
import { fetchLedgerCounts, fetchLedgerPage } from "@/shared/infra/autonomy/autonomy.functions";
import { fetchAutonomy } from "@/shared/infra/evaluation/evaluation.functions";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { AutonomyStatus } from "@/shared/infra/evaluation/rule-sandbox.server";
import { EVENT_CATEGORIES, eventCategory, eventLabel } from "./event-labels";
import { ReleasePathHold } from "./release-path-hold";
import { RepairRemoved } from "./repair-removed";
import { repairRemovals } from "./repair-removals";

/**
 * Every decision the system made on its own. The filter is a URL state (`kind`, `target`) so a
 * link, for example from a dossier, opens the ledger already narrowed. Totals come from the whole
 * table, never from the rows loaded so far.
 */

const PAGE_SIZE = 50;
const OTHER = "Other";

export interface LedgerFilter {
  kind?: string | undefined;
  target?: string | undefined;
}

/** A run's before/after coverage, so a verifier change that lowers the verified share is visible. */
function coverageChange(before: unknown, after: unknown): string | undefined {
  const read = (v: unknown) => {
    if (!v || typeof v !== "object") return undefined;
    const o = v as Record<string, unknown>;
    const n = (k: string) => (typeof o[k] === "number" ? (o[k] as number) : undefined);
    const verified = n("verified");
    if (verified === undefined) return undefined;
    return {
      verified,
      uncertain: n("uncertain") ?? 0,
      rejected: n("rejected") ?? 0,
    };
  };
  const a = read(after);
  if (!a) return undefined;
  const b = read(before);
  const step = (from: number, to: number) => (from === to ? `${to}` : `${from} → ${to}`);
  return b
    ? `${step(b.verified, a.verified)} verified · ${step(b.uncertain, a.uncertain)} uncertain · ${step(b.rejected, a.rejected)} rejected`
    : `after: ${a.verified} verified, ${a.uncertain} uncertain, ${a.rejected} rejected`;
}

const categoryOf = (kind: string): string => eventCategory(kind) ?? OTHER;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function LedgerPage({
  kind,
  target,
  onChange,
}: LedgerFilter & { onChange: (next: LedgerFilter) => void }) {
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [events, setEvents] = useState<AutonomyEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(kind ? categoryOf(kind) : null);
  const [rules, setRules] = useState<AutonomyStatus | null>(null);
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

  const load = useCallback(
    (before: string | null) => {
      const mine = ++latest.current;
      setLoading(true);
      setError(null);
      fetchLedgerPage({
        data: {
          ...(actions ? { actions } : {}),
          ...(target ? { target } : {}),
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
    [actions, target],
  );

  // Totals follow the target only: the buttons show what each kind would give.
  useEffect(() => {
    let live = true;
    setCounts(null);
    fetchLedgerCounts({ data: target ? { target } : {} })
      .then((c) => live && setCounts(c))
      .catch((e) => live && setError(message(e)));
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
    if (kind) onChange({ kind: undefined, target });
  };

  const categories = [
    ...EVENT_CATEGORIES.filter((c) => categoryTotals.has(c)),
    ...(categoryTotals.has(OTHER) ? [OTHER] : []),
  ];
  const filtered = Boolean(kind || category || target);

  return (
    <div className="space-y-6">
      <PageTitle subtitle="Every decision the system made on its own, kept for good. Only heartbeat kinds, which say a loop ran, are pruned.">
        Ledger
      </PageTitle>

      <Panel title="Decision ledger" right={<Tag mono>{events.length} shown</Tag>}>
        {counts && (
          <div className="mb-3 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <Btn
                size="sm"
                variant={!category ? "primary" : "ghost"}
                onClick={() => pickCategory(null)}
              >
                All {allTotal}
              </Btn>
              {categories.map((c) => (
                <Btn
                  key={c}
                  size="sm"
                  variant={category === c ? "primary" : "ghost"}
                  onClick={() => pickCategory(category === c ? null : c)}
                >
                  {c} {categoryTotals.get(c)}
                </Btn>
              ))}
            </div>
            {category && (
              <div className="flex flex-wrap gap-1.5">
                {kindsInCategory.map((k) => (
                  <Btn
                    key={k}
                    size="sm"
                    variant={kind === k ? "primary" : "ghost"}
                    onClick={() => onChange({ kind: kind === k ? undefined : k, target })}
                  >
                    {eventLabel(k)} {counts[k]}
                  </Btn>
                ))}
              </div>
            )}
          </div>
        )}
        {target && (
          <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
            Only events about
            <Tag mono>{target}</Tag>
            <Btn size="sm" variant="ghost" onClick={() => onChange({ kind, target: undefined })}>
              Remove
            </Btn>
          </div>
        )}

        {error && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            The ledger could not be read: {error}
          </p>
        )}

        {events.length === 0 && !loading && !error ? (
          <p className="text-sm text-muted-foreground">
            {filtered
              ? "No events match this filter."
              : "No decisions recorded yet. Each loop appends one line per decision; the catalogue is the state, this is the history."}
          </p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {events.map((e) => (
              <ListRow
                key={e.id}
                title={
                  <span className="text-xs">
                    {eventLabel(e.action)}{" "}
                    <span className="text-muted-foreground">
                      ·{" "}
                      {e.targetCollection === "drones" ? (
                        <Link
                          to="/systems/$id"
                          params={{ id: e.targetId.split("/")[0]! }}
                          className="text-primary hover:underline"
                        >
                          {e.targetCollection}/{e.targetId}
                        </Link>
                      ) : (
                        `${e.targetCollection}/${e.targetId}`
                      )}
                    </span>
                  </span>
                }
                subtitle={[e.reason, coverageChange(e.before, e.after)].filter(Boolean).join(" · ")}
                {...(e.action === "catalog_repaired" && repairRemovals(e.before).length
                  ? { below: <RepairRemoved event={e} /> }
                  : {})}
                {...(e.action === "verifier_path_held" && !e.reversedBy
                  ? { actions: <ReleasePathHold rule={e.targetId} onDone={() => load(null)} /> }
                  : {})}
                meta={
                  <>
                    <Tag mono>{e.actor}</Tag>
                    {e.verdict && <Tag mono>{e.verdict}</Tag>}
                    {e.reversedBy && <Tag tone="danger">reversed</Tag>}
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {e.at.slice(0, 16).replace("T", " ")}
                    </span>
                  </>
                }
              />
            ))}
          </ul>
        )}
        {loading && <p className="mt-2 text-xs text-muted-foreground">Loading…</p>}
        {cursor && !loading && (
          <div className="mt-3">
            <Btn size="sm" onClick={() => load(cursor)}>
              Load more
            </Btn>
          </div>
        )}
      </Panel>

      <Panel
        title="Rule lifecycle"
        right={
          rules ? (
            <Tag tone={rules.autopromote ? "success" : "muted"} mono>
              {rules.autopromote ? "auto-promotion on" : "auto-promotion off"}
            </Tag>
          ) : undefined
        }
      >
        <p className="text-xs text-muted-foreground">
          Generated extraction rules are earned per category: shadow on unseen reports, then
          auto-activated only above the precision and trust bars. This is the same
          <Link to="/evaluation" className="mx-1 text-primary hover:underline">
            evaluation
          </Link>
          machinery; the ledger above records every decision the system made, the list below records
          rule decisions.
        </p>
        {rules && rules.recent.length > 0 ? (
          <ul className="mt-2 divide-y divide-border border-t border-border">
            {rules.recent.map((r, i) => (
              <ListRow
                key={`${r.ruleId}|${i}`}
                title={<span className="font-mono text-xs">{r.ruleId}</span>}
                subtitle={r.note ?? undefined}
                meta={
                  <>
                    <Tag mono>{r.decision}</Tag>
                    <Tag mono>{r.actor}</Tag>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {r.at.slice(0, 10)}
                    </span>
                  </>
                }
              />
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">No rule decisions recorded.</p>
        )}
      </Panel>
    </div>
  );
}

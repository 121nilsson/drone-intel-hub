import { Link } from "@tanstack/react-router";
import { firstCounterparts } from "@/entities/drone/system-hierarchy";
import { useServerFn } from "@tanstack/react-start";
import { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from "react";
import { consensus } from "@/entities/drone/consensus";
import { groupSpecs } from "@/entities/drone/spec-groups";
import { headlineFigure, type HeadlineFigure } from "@/entities/drone/headline-figure";
import { SCOPE_LABEL } from "@/entities/drone/scope-class";
import { DOMAINS, type Domain, type Drone, type DroneScope } from "@/entities/drone/types";
import { cn } from "@/lib/utils";
import { CountryBadge } from "@/shared/ui/country-badge";
import { rfBandLabel } from "@/shared/ui/format";
import { ieeeLabel } from "@/entities/normalization/bands";
import { effectiveInstallationId, effectivePropulsionId } from "@/entities/normalization/taxonomy";
import { effectiveIeeeBands, linkIsFiber } from "@/entities/normalization/rf";
import { useDispatches, useDrones, useServices, useAttached } from "@/shared/infra/use-services";
import { fetchWikipediaReference } from "@/shared/infra/wikipedia/functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { useRememberedChoice, useRememberedSearch } from "@/shared/ui/remembered";
import { TimeAgo } from "@/shared/ui/time-ago";
import { useSeen } from "@/shared/ui/use-seen";
import { byFrequency } from "@/shared/ui/facets";
import { SearchInput, Select } from "@/shared/ui/fields";
import {
  ActiveFilters,
  FacetGroup,
  FilterChip,
  FilterLayout,
  type ActiveFilter,
} from "@/shared/ui/filters";
import {
  Btn,
  Callout,
  Card,
  CardGrid,
  EmptyState,
  Loading,
  PageTitle,
  Segmented,
  Sparkline,
  Tag,
  Eyebrow,
} from "@/shared/ui/primitives";
import { duplicateGroupStandings } from "@/entities/drone/duplicate-standing";
import { applyReference } from "@/features/catalog/reference-import";
import { bandChoices } from "@/features/catalog/band-choices";
import { lastReports } from "@/features/catalog/last-report";
import { DuplicatesPanel } from "@/features/catalog/duplicates-panel";
import { RetiredEntries } from "@/features/catalog/retired-entries";
import { useRelatedIntel, RelatedChips } from "@/shared/ui/intel-graph";
import {
  DEFAULT_SORT,
  emptyFacets,
  fromSearchParams,
  parseCatalogSearchParams,
  toCatalogSearch,
  type CatalogState,
  type CatalogSort,
} from "@/features/catalog/catalog-state";

/** How firmly a figure stands, in words: the same on a card as in the list. */
const figureState = (f: { sources: number; disputed: boolean; unconfirmed: boolean }) =>
  [
    `${f.sources} source${f.sources === 1 ? "" : "s"}`,
    ...(f.disputed ? ["disputed"] : []),
    ...(f.unconfirmed ? ["unconfirmed"] : []),
  ].join(" · ");

const CatalogCard = memo(function CatalogCard({ d, cp }: { d: Drone; cp: Drone | undefined }) {
  // The two best-known figures, never a price or a programme number.
  const top = groupSpecs(d.specs)
    .filter((g) => g.id !== "cost" && g.id !== "other")
    .flatMap((g) => g.specs)
    .slice(0, 2)
    .map((x) => {
      const c = consensus(x);
      return { key: x.key, label: x.label, ...c, unconfirmed: !!c.unconfirmed };
    });
  // The catalogue is not paged, and each card's related intel is a scan of the whole catalogue:
  // compute it for the cards that have come into view, not for all of them up front.
  const [ref, seen] = useSeen<HTMLAnchorElement>();
  const relatedIntel = useRelatedIntel(d.id, { enabled: seen });
  return (
    <Card interactive>
      <Link
        ref={ref}
        to="/systems/$id"
        params={{ id: d.id }}
        className="block min-w-0 flex-1 p-(--panel-pad)"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="break-words font-semibold">
              <span className="mr-1.5 text-xs text-muted-foreground">
                <CountryBadge code={d.origin} />
              </span>
              {d.name}
            </h3>
            <p className="truncate text-sm text-muted-foreground">
              {[d.cyrillic, ...d.aliases].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Tag tone="primary" className="shrink-0">
            {d.domain}
          </Tag>
        </div>
        {top.length > 0 && (
          <ul className="mt-2 space-y-0.5 break-words font-mono text-xs text-foreground/80">
            {top.map((x) => (
              <li key={x.key}>
                {x.label} {x.display}
                <span className="ml-1.5 text-muted-foreground">{figureState(x)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {d.operators.map((o) => (
            <Tag key={o} tone="accent" caps={false} mono={false}>
              Op <CountryBadge code={o} />
            </Tag>
          ))}
          {d.rf.slice(0, 3).map((r, i) => (
            <Tag key={i}>
              {linkIsFiber(r)
                ? "fiber"
                : r.freqMHz
                  ? `${r.role} ${r.freqMHz[0]}–${r.freqMHz[1]}`
                  : r.band}
            </Tag>
          ))}
        </div>
        {relatedIntel && relatedIntel.edges.length > 0 && (
          <div className="mt-2">
            <RelatedChips edges={relatedIntel.edges} maxChips={3} />
          </div>
        )}
      </Link>
      {cp && (
        <Link
          to="/counterparts"
          search={{ a: d.id, b: cp.id }}
          className="border-t border-border px-(--panel-pad) py-2.5 text-xs font-semibold text-primary underline-offset-[3px] hover:underline"
        >
          Compare vs {cp.name} →
        </Link>
      )}
    </Card>
  );
});

/**
 * The system's best figure for what kind of system it is (entities/drone/headline-figure.ts),
 * with how firmly it stands: its source count, and "unconfirmed" or "disputed" when that is so.
 */
function Headline({ h }: { h: HeadlineFigure | undefined }) {
  if (!h) return <span className="text-muted-foreground">—</span>;
  return (
    <span>
      {h.label}: {h.display}
      <span className="ml-1.5 text-muted-foreground">{figureState(h)}</span>
    </span>
  );
}

function SystemName({ d, series }: { d: Drone; series: number[] | undefined }) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <Link to="/systems/$id" params={{ id: d.id }} className="font-semibold hover:text-primary">
        {d.name}
      </Link>
      {d.cyrillic && <span className="font-mono text-xs text-muted-foreground">{d.cyrillic}</span>}
      {d.systemClass === "family" && (
        <Eyebrow as="span" title="A family: the umbrella its variants point at">
          family
        </Eyebrow>
      )}
      {series?.some((v) => v > 0) && (
        <span title="Reports over the last 7 days">
          <Sparkline values={series} />
        </span>
      )}
    </span>
  );
}

/**
 * A row of the compact list where the table has no room. The name keeps the line; what is short
 * (country, domain, scope) goes under it, and the figure stands beside it or, on a phone, below.
 */
function SystemRow({
  d,
  series,
  headline,
  reported,
}: {
  d: Drone;
  series: number[] | undefined;
  headline: HeadlineFigure | undefined;
  reported: string | undefined;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 @xl/table:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_5rem]">
      <div className="min-w-0">
        <SystemName d={d} series={series} />
      </div>
      <div className="text-right font-mono text-xs text-muted-foreground @xl/table:col-start-3 @xl/table:row-start-1">
        <TimeAgo iso={reported} />
      </div>
      <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-2 font-mono text-xs text-muted-foreground @xl/table:col-span-1 @xl/table:col-start-1">
        <CountryBadge code={d.origin} />
        <span>{d.domain}</span>
        {d.scope && <span>· {scopeCell(d)}</span>}
      </div>
      <div
        className={cn(
          "col-span-2 min-w-0 font-mono text-xs text-foreground/80 @xl/table:col-span-1 @xl/table:col-start-2 @xl/table:row-span-2 @xl/table:row-start-1",
          !headline && "hidden @xl/table:block",
        )}
      >
        <Headline h={headline} />
      </div>
    </div>
  );
}

const VIEWS = ["compact", "cards"] as const;

const SCOPE_OPTIONS = ["unmanned", "counter_uas", "other", "none"] as const;
const scopeLabel = (v: string) =>
  v === "none" ? "Not classed" : (SCOPE_LABEL[v as DroneScope] ?? v);
/** The compact table's cell: the scope's name, or a dash when the entry is not classed. */
const scopeCell = (d: Drone) => (d.scope ? scopeLabel(d.scope) : "—");
const familyLabel = (v: string) => (v === "none" ? "Not stated" : v);

type Facets = CatalogState["facets"];
type ListFacet = Exclude<keyof Facets, "fiberOnly">;

/** Removable chips for every facet in force, labelled the way the sidebar shows them. */
function activeFilters(f: Facets, setF: (next: Facets) => void): ActiveFilter[] {
  const out: ActiveFilter[] = [];
  const list = (
    key: ListFacet,
    label: (v: string) => ActiveFilter["label"],
    text: (v: string) => string = (v) => v,
  ) => {
    const values: string[] = f[key];
    for (const v of values)
      out.push({
        id: `${key}-${v}`,
        label: label(v),
        text: text(v),
        clear: () => setF({ ...f, [key]: values.filter((x) => x !== v) }),
      });
  };
  list("domains", (v) => v);
  list("origin", (v) => <CountryBadge code={v} />);
  list(
    "operators",
    (v) => (
      <>
        Op <CountryBadge code={v} />
      </>
    ),
    (v) => `operator ${v}`,
  );
  list("bands", (v) => rfBandLabel(v));
  list("ieeeBands", (v) => ieeeLabel(v));
  list("natoBands", (v) => v);
  // The raw propulsion group is gone from the sidebar; a link that still carries it filters, and
  // its chip is here so it can be cleared.
  list("propulsion", (v) => v);
  list("propulsionIds", (v) => familyLabel(v));
  list("installationIds", (v) => v);
  list("protocols", (v) => v);
  list(
    "scope",
    (v) => scopeLabel(v),
    (v) => `scope ${scopeLabel(v)}`,
  );
  if (f.fiberOnly)
    out.push({
      id: "fiber",
      label: "Fiber link",
      text: "fiber link",
      clear: () => setF({ ...f, fiberOnly: false }),
    });
  return out;
}

import { ContextChart } from "@/shared/ui/charts/context-chart";
export function CatalogPage({
  url,
  setUrl,
}: {
  url: Record<string, string>;
  setUrl: (next: Record<string, string>) => void;
}) {
  const drones = useDrones();
  const dispatches = useDispatches();
  const svc = useServices();
  const attached = useAttached();
  const { drones: repo } = svc;
  // Search, sort and facets are URL state: the URL is the single truth, changes navigate with a
  // replace so a shared or refreshed link always restores the exact view. Session-only bits
  // (the duplicate panel, import notes, the view switch) stay local.
  useRememberedSearch("catalog", url, setUrl, parseCatalogSearchParams);
  const state = useMemo(() => fromSearchParams(url), [url]);
  const f = state.facets;
  const { q, sort } = state;
  // Navigation is replace-only: a filter click is not a page the analyst wants in history.
  const setQ = useCallback(
    (next: string) => setUrl(toCatalogSearch({ ...state, q: next })),
    [setUrl, state],
  );
  const setSort = useCallback(
    (next: CatalogSort) => setUrl(toCatalogSearch({ ...state, sort: next })),
    [setUrl, state],
  );
  const setF = useCallback(
    (next: typeof f) => setUrl(toCatalogSearch({ ...state, facets: next })),
    [setUrl, state],
  );
  const clearFacets = () => setF(emptyFacets());
  const clearAll = () =>
    setUrl(toCatalogSearch({ q: "", sort: DEFAULT_SORT, facets: emptyFacets() }));
  const [view, setView] = useRememberedChoice("catalog-view", "compact", VIEWS);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const importingRef = useRef(false);
  const fetchReference = useServerFn(fetchWikipediaReference);
  // Most frequent first: facet groups show their first options until opened.
  const opts = useMemo(
    () => ({
      scopeCounts: Object.fromEntries(
        SCOPE_OPTIONS.map((s) => [s, drones.filter((d) => (d.scope ?? "none") === s).length]),
      ) as Record<(typeof SCOPE_OPTIONS)[number], number>,
      origin: byFrequency(drones.map((d) => d.origin)),
      operators: byFrequency(drones.flatMap((d) => d.operators)),
      bands: bandChoices(drones.flatMap((d) => d.rf.map((r) => r.band))),
      ieee: byFrequency(drones.flatMap((d) => d.rf.flatMap((r) => effectiveIeeeBands(r)))),
      // "none" is an entry whose propulsion maps onto no family; it counts as a choice of its own.
      families: byFrequency(drones.map((d) => effectivePropulsionId(d) ?? "none")),
      familyCounts: drones.reduce<Record<string, number>>((m, d) => {
        const id = effectivePropulsionId(d) ?? "none";
        m[id] = (m[id] ?? 0) + 1;
        return m;
      }, {}),
      installations: byFrequency(drones.map((d) => effectiveInstallationId(d))),
    }),
    [drones],
  );
  // 7-day report frequency per system, derived from dispatch provenance.
  const reportSeries = useMemo(() => {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const series = new Map<string, number[]>();
    for (const d of dispatches) {
      const ids = d.droneIds ?? [];
      if (!ids.length) continue;
      const ts = Date.parse(d.processedAt ?? d.publishedAt ?? d.createdAt);
      if (!Number.isFinite(ts)) continue;
      const ageDays = Math.floor((now - ts) / dayMs);
      if (ageDays < 0 || ageDays >= 7) continue;
      for (const id of ids) {
        const arr = series.get(id) ?? Array.from({ length: 7 }, () => 0);
        arr[6 - ageDays] = (arr[6 - ageDays] ?? 0) + 1;
        series.set(id, arr);
      }
    }
    return series;
  }, [dispatches]);
  const lastReport = useMemo(() => lastReports(dispatches), [dispatches]);
  // Parsing a new URL also rebuilds the facets. Defer the whole search snapshot so typing
  // can reuse the previous list while the input and browser URL update immediately.
  const search = useDeferredValue(state);
  // `search` reads the live repository, so `drones` (which changes with it) is a dependency:
  // without it an import, merge or sync leaves the list showing the catalogue as it was.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const results = useMemo(() => repo.search(search.q, search.facets), [repo, drones, search]);
  // One pass over the catalogue for every card's counterpart, not one resolution per card.
  const counterparts = useMemo(() => firstCounterparts(drones), [drones]);
  const sorted = useMemo(() => {
    const { sort } = search;
    const list = [...results];
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "updated") list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    else if (sort === "reported")
      list.sort((a, b) => (lastReport.get(b.id) ?? "").localeCompare(lastReport.get(a.id) ?? ""));
    else list.sort((a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name));
    return list;
  }, [results, search, lastReport]);
  const active = useMemo(() => activeFilters(f, setF), [f, setF]);
  // One consensus pass per entry, not one per row render.
  const headlines = useMemo(() => new Map(drones.map((d) => [d.id, headlineFigure(d)])), [drones]);

  async function importReference() {
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    setImportNote(null);
    try {
      const res = await fetchReference();
      if (!res.ok) {
        setImportNote(res.error);
        return;
      }
      const report = applyReference(repo.list(), res.cards);
      for (const drone of report.changed) repo.upsert(drone);
      const skipped = report.skipped + res.skipped;
      const tail = res.truncated ? ", truncated" : "";
      setImportNote(
        `created ${report.created}, enriched ${report.enriched}, linked ${report.linked}, skipped ${skipped}, spec figures ${report.specClaims}${tail}`,
      );
    } catch (e) {
      setImportNote(e instanceof Error ? e.message : "Reference import failed");
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  }
  // Same name in another spelling, a name that is another entry's alias, or one Wikidata item.
  // The page reads the view; the gate also reads the stored documents, which hold the merge
  // history the view folds away. A group whose every pair is answered is not a duplicate.
  const duplicates = useMemo(() => duplicateGroupStandings(drones, repo.list()), [repo, drones]);

  const columns = useMemo<Column<Drone>[]>(
    () => [
      {
        id: "system",
        header: "System",
        cell: (d) => <SystemName d={d} series={reportSeries.get(d.id)} />,
      },
      {
        id: "origin",
        header: "Origin",
        width: "5rem",
        cell: (d) => <CountryBadge code={d.origin} />,
      },
      {
        id: "domain",
        header: "Domain",
        width: "5.5rem",
        className: "font-mono text-xs",
        cell: (d) => d.domain,
      },
      {
        id: "headline",
        header: "Headline figure",
        width: "34%",
        className: "font-mono text-xs",
        cell: (d) => <Headline h={headlines.get(d.id)} />,
      },
      {
        id: "scope",
        header: "Scope",
        width: "6.5rem",
        className: "whitespace-nowrap font-mono text-xs text-muted-foreground",
        cell: scopeCell,
      },
      {
        id: "updated",
        header: "Last report",
        width: "7.5rem",
        className: "whitespace-nowrap font-mono text-xs text-muted-foreground",
        cell: (d) => <TimeAgo iso={lastReport.get(d.id)} />,
      },
    ],
    [reportSeries, lastReport, headlines],
  );

  // Keep the compact table and the card grid out of the urgent input render.
  const resultList = useMemo(
    () =>
      view === "compact" ? (
        <DataTable
          label="Systems"
          columns={columns}
          rows={sorted}
          rowKey={(d) => d.id}
          tableFrom="4xl"
          card={(d) => (
            <SystemRow
              d={d}
              series={reportSeries.get(d.id)}
              headline={headlines.get(d.id)}
              reported={lastReport.get(d.id)}
            />
          )}
        />
      ) : (
        <CardGrid>
          {sorted.map((d) => {
            const cp = counterparts.get(d.id);
            return <CatalogCard key={d.id} d={d} cp={cp} />;
          })}
        </CardGrid>
      ),
    [view, columns, sorted, reportSeries, headlines, lastReport, counterparts],
  );

  // The repositories fill asynchronously after SSR; until then every list reads empty, which
  // would read as a legitimately empty catalog. Hold a loading state instead.
  if (!attached) return <Loading label="Loading catalog…" />;

  const toggleIn = (key: ListFacet) => (v: string) => {
    const values: string[] = f[key];
    setF({ ...f, [key]: values.includes(v) ? values.filter((x) => x !== v) : [...values, v] });
  };

  return (
    <div className="space-y-4">
      <PageTitle subtitle="Search and filter catalogued unmanned systems, RF links, and merge duplicates.">
        Systems catalog
      </PageTitle>
      <ContextChart id={23} label="Field coverage" />
      <FilterLayout
        activeCount={active.length}
        onClear={clearFacets}
        resultLabel={`Show ${sorted.length} system${sorted.length === 1 ? "" : "s"}`}
        filters={
          <>
            <FacetGroup
              label="Domain"
              options={DOMAINS}
              value={f.domains}
              onToggle={(v) => toggleIn("domains")(v as Domain)}
            />
            <FacetGroup
              label="Scope"
              options={SCOPE_OPTIONS}
              value={f.scope}
              onToggle={toggleIn("scope")}
              render={(o) =>
                `${scopeLabel(o)} ${opts.scopeCounts[o as keyof typeof opts.scopeCounts]}`
              }
            />
            <FacetGroup
              label="Country of origin"
              options={opts.origin}
              value={f.origin}
              onToggle={toggleIn("origin")}
              render={(o) => <CountryBadge code={o} />}
            />
            <FacetGroup
              label="Battlefield operator"
              options={opts.operators}
              value={f.operators}
              onToggle={toggleIn("operators")}
              render={(o) => <CountryBadge code={o} />}
            />
            <FacetGroup
              label="RF band"
              options={opts.bands.bands}
              value={f.bands.filter((v) => opts.bands.bands.includes(v))}
              onToggle={toggleIn("bands")}
            />
            <FacetGroup
              label="Antenna, network or tether"
              options={opts.bands.notBands}
              value={f.bands.filter((v) => opts.bands.notBands.includes(v))}
              onToggle={toggleIn("bands")}
            />
            <FacetGroup
              label="IEEE band"
              options={opts.ieee}
              value={f.ieeeBands}
              onToggle={toggleIn("ieeeBands")}
              render={(o) => ieeeLabel(o)}
              searchText={(o) => ieeeLabel(o)}
            />
            <FacetGroup
              label="Propulsion family"
              options={opts.families}
              value={f.propulsionIds}
              onToggle={toggleIn("propulsionIds")}
              render={(o) => (o === "none" ? `Not stated ${opts.familyCounts[o] ?? 0}` : o)}
              searchText={familyLabel}
            />
            <FacetGroup
              label="Installation"
              options={opts.installations}
              value={f.installationIds}
              onToggle={toggleIn("installationIds")}
            />
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">Link</p>
              <FilterChip
                pressed={f.fiberOnly}
                onClick={() => setF({ ...f, fiberOnly: !f.fiberOnly })}
              >
                Fiber link
              </FilterChip>
            </div>
          </>
        }
      >
        {(duplicates.open.length > 0 || duplicates.keptApart.length > 0) && (
          <Callout
            title={`${duplicates.open.length} possible duplicate group${duplicates.open.length === 1 ? "" : "s"}`}
            action={showDuplicates ? "Hide" : "Review"}
            expanded={showDuplicates}
            onClick={() => setShowDuplicates((v) => !v)}
          >
            {duplicates.keptApart.length > 0
              ? `${duplicates.keptApart.length} suggested pair${duplicates.keptApart.length === 1 ? " is" : "s are"} kept apart, with the reason`
              : "Review and merge them into single catalog entries"}
          </Callout>
        )}
        {showDuplicates && (duplicates.open.length > 0 || duplicates.keptApart.length > 0) && (
          <DuplicatesPanel open={duplicates.open} keptApart={duplicates.keptApart} />
        )}
        <RetiredEntries />
        <div className="space-y-3 rounded-lg border border-border bg-card p-(--panel-pad)">
          <SearchInput
            label="Search systems"
            value={q}
            onChange={setQ}
            placeholder="Search Geran, Герань, Shahed, Kometa, NVIDIA…"
          />
          <ActiveFilters filters={active} onClearAll={clearFacets} />
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto text-xs text-muted-foreground" role="status">
              {sorted.length} systems
            </p>
            <Select
              size="sm"
              value={sort}
              onChange={(e) => setSort(e.target.value as CatalogSort)}
              aria-label="Sort systems"
            >
              <option value="name">Sort: name</option>
              <option value="updated">Sort: recently updated</option>
              <option value="reported">Sort: latest report</option>
              <option value="domain">Sort: domain</option>
            </Select>
            <Segmented
              label="Catalog view"
              value={view}
              onChange={setView}
              options={[
                { value: "compact", label: "Compact" },
                { value: "cards", label: "Cards" },
              ]}
            />
          </div>
        </div>
        {sorted.length === 0 ? (
          drones.length ? (
            <EmptyState
              action={
                <Btn variant="link" onClick={clearAll}>
                  Clear search and filters
                </Btn>
              }
            >
              No systems match the current search and filters.
            </EmptyState>
          ) : (
            <EmptyState>
              No systems catalogued yet. Ingest a report from the{" "}
              <Link to="/intake" className="text-primary underline">
                intake queue
              </Link>{" "}
              or import the reference catalog below.
            </EmptyState>
          )
        ) : (
          resultList
        )}
        {/* Reference imports are occasional maintenance, so they sit under the list. */}
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Btn
            size="sm"
            variant="ghost"
            disabled={importing}
            onClick={() => void importReference()}
          >
            {importing ? "Importing…" : "Import reference catalog"}
          </Btn>
          <Btn
            size="sm"
            variant="ghost"
            title="Adds seeded reference systems this catalog does not have. Never re-adds one an analyst merged or deleted away."
            onClick={() => {
              const added = repo.addMissingDefaults?.() ?? 0;
              setImportNote(
                added
                  ? `Loaded ${added} missing reference ${added === 1 ? "system" : "systems"}`
                  : "No missing reference systems",
              );
            }}
          >
            Load missing
          </Btn>
          {importNote && (
            <p className="w-full font-mono text-xs text-muted-foreground" role="status">
              {importNote}
            </p>
          )}
        </div>
      </FilterLayout>
    </div>
  );
}

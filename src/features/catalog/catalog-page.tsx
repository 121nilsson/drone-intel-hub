import { Link } from "@tanstack/react-router";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { EVIDENCE_LEVELS, evidenceOf, type EvidenceLevel } from "@/entities/drone/evidence";
import {
  FIGURE_MEASURES,
  figureFilterText,
  measuredFigure,
  formatFigureFilter,
  parseFigureFilters,
} from "@/entities/drone/figure-filter";
import { headlineFigure, type HeadlineFigure } from "@/entities/drone/headline-figure";
import { ROLE_LABEL, ROLES, roleFacetsOf, type Role } from "@/entities/drone/role-class";
import { SCOPE_LABEL } from "@/entities/drone/scope-class";
import { DOMAINS, type Domain, type Drone, type DroneScope } from "@/entities/drone/types";
import { picturesBySystem, withAllLinked } from "@/entities/media/system-picture";
import { ieeeLabel } from "@/entities/normalization/bands";
import { countryText } from "@/entities/normalization/country";
import { effectiveIeeeBands } from "@/entities/normalization/rf";
import { effectiveInstallationId, effectivePropulsionId } from "@/entities/normalization/taxonomy";
import { bandChoices } from "@/features/catalog/band-choices";
import { evidenceCounts, filedPosts, makerChoices } from "@/features/catalog/catalog-list";
import {
  CatalogCard,
  EvidenceCell,
  Headline,
  SystemName,
  SystemRow,
  WeekReports,
} from "@/features/catalog/catalog-rows";
import {
  DEFAULT_SORT,
  emptyFacets,
  fromSearchParams,
  parseCatalogSearchParams,
  toCatalogSearch,
  type CatalogSort,
  type CatalogState,
} from "@/features/catalog/catalog-state";
import { withBound } from "@/features/catalog/figure-bounds";
import { FigureFilters } from "@/features/catalog/figure-filters";
import { postTime } from "@/entities/dispatch/post-time";
import { lastReports } from "@/features/catalog/last-report";
import {
  useAttached,
  useDispatches,
  useDrones,
  useServices,
  useSystemNames,
} from "@/shared/infra/use-services";
import { CountryBadge } from "@/shared/ui/country-badge";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { byFrequency } from "@/shared/ui/facets";
import { SearchInput, Select } from "@/shared/ui/fields";
import {
  ActiveFilters,
  FacetGroup,
  FilterChip,
  FilterLayout,
  type ActiveFilter,
} from "@/shared/ui/filters";
import { rfBandLabel } from "@/shared/ui/format";
import { ImageBlurToggle, useLinkedPictures } from "@/shared/ui/media";
import { Btn, CardGrid, EmptyState, Loading, PageTitle, Segmented } from "@/shared/ui/primitives";
import { useRememberedChoice, useRememberedSearch } from "@/shared/ui/remembered";
import { TimeAgo } from "@/shared/ui/time-ago";

/** The filters over fields few systems have, closed until asked for. */
function MoreFilters({ active, children }: { active: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const shown = open || active;
  return (
    <div className="space-y-5 border-t border-border pt-4">
      <Btn
        variant="link"
        size="sm"
        aria-expanded={shown}
        disabled={active}
        onClick={() => setOpen((v) => !v)}
      >
        {shown ? "Fewer filters" : "More filters"}
      </Btn>
      {shown && children}
    </div>
  );
}

const EVIDENCE_LABEL: Record<EvidenceLevel, string> = {
  confirmed: "Confirmed figure",
  unconfirmed: "Only unconfirmed",
  none: "No figure",
};

const VIEWS = ["compact", "cards"] as const;

const SCOPE_OPTIONS = ["unmanned", "counter_uas", "other", "none"] as const;
const scopeLabel = (v: string) =>
  v === "none" ? "Not classed" : (SCOPE_LABEL[v as DroneScope] ?? v);
const ROLE_OPTIONS = [...ROLES, "none"] as const;
const roleLabel = (v: string) => (v === "none" ? "Not stated" : (ROLE_LABEL[v as Role] ?? v));
const familyLabel = (v: string) => (v === "none" ? "Not stated" : v);

type Facets = CatalogState["facets"];
type ListFacet = Exclude<keyof Facets, "fiberOnly" | "confirmedFigures">;

/** Removable chips for every facet in force, labelled the way the sidebar shows them. */
function activeFilters(
  f: Facets,
  setF: (next: Facets) => void,
  makerLabel: (key: string) => string,
): ActiveFilter[] {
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
  list("origin", (v) => <CountryBadge code={v} />, countryText);
  list(
    "operators",
    (v) => (
      <>
        Op <CountryBadge code={v} />
      </>
    ),
    (v) => `operator ${countryText(v)}`,
  );
  list(
    "makers",
    (v) => makerLabel(v),
    (v) => `maker ${makerLabel(v)}`,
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
  list(
    "roles",
    (v) => roleLabel(v),
    (v) => `role ${roleLabel(v)}`,
  );
  const bound = (v: string) => parseFigureFilters([v]).map(figureFilterText).join("");
  list("figures", bound, bound);
  if (f.confirmedFigures && f.figures.length)
    out.push({
      id: "confirmed-figures",
      label: "Confirmed figures only",
      text: "confirmed figures only",
      clear: () => setF({ ...f, confirmedFigures: false }),
    });
  if (f.fiberOnly)
    out.push({
      id: "fiber",
      label: "Fiber link",
      text: "fiber link",
      clear: () => setF({ ...f, fiberOnly: false }),
    });
  return out;
}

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
  const names = useSystemNames();
  const attached = useAttached();
  const { drones: repo } = svc;
  // Search, sort and facets are URL state: the URL is the single truth, changes navigate with a
  // replace so a shared or refreshed link always restores the exact view. Session-only bits
  // (the view switch, which filter groups are open) stay local.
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
  // Leaving a bound field and the click that left it are two changes in one gesture, and the URL of
  // the first may not have come back before the second: each builds on the newest view asked for.
  const newest = useRef(state);
  useEffect(() => {
    newest.current = state;
  }, [state]);
  const changeF = (change: (now: Facets) => Partial<Facets>) => {
    const now = newest.current;
    newest.current = { ...now, facets: { ...now.facets, ...change(now.facets) } };
    setUrl(toCatalogSearch(newest.current));
  };
  const clearFacets = () => setF(emptyFacets());
  const setEvidence = useCallback(
    (evidence: EvidenceLevel | undefined) => setUrl(toCatalogSearch({ ...state, evidence })),
    [setUrl, state],
  );
  const clearAll = () =>
    setUrl(toCatalogSearch({ q: "", sort: DEFAULT_SORT, facets: emptyFacets() }));
  const [view, setView] = useRememberedChoice("catalog-view", "compact", VIEWS);
  // Most frequent first: facet groups show their first options until opened.
  const opts = useMemo(
    () => ({
      scopeCounts: Object.fromEntries(
        SCOPE_OPTIONS.map((s) => [s, drones.filter((d) => (d.scope ?? "none") === s).length]),
      ) as Record<(typeof SCOPE_OPTIONS)[number], number>,
      roleCounts: drones.flatMap(roleFacetsOf).reduce<Record<string, number>>((m, r) => {
        m[r] = (m[r] ?? 0) + 1;
        return m;
      }, {}),
      figures: Object.fromEntries(
        FIGURE_MEASURES.map((m) => [m.id, drones.filter((d) => measuredFigure(d, m)).length]),
      ),
      origin: byFrequency(drones.map((d) => d.origin)),
      makers: makerChoices(drones),
      // How many systems a filter can say anything about: most of these fields are thinly filled.
      known: {
        operators: drones.filter((d) => d.operators.length).length,
        rf: drones.filter((d) => d.rf.length).length,
        propulsion: drones.filter((d) => effectivePropulsionId(d)).length,
        installation: drones.filter((d) => effectiveInstallationId(d)).length,
      },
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
  const posts = useMemo(() => filedPosts(dispatches, drones), [dispatches, drones]);
  // 7-day report frequency per system, derived from dispatch provenance.
  const reportSeries = useMemo(() => {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const series = new Map<string, number[]>();
    for (const d of posts) {
      const ids = d.droneIds ?? [];
      if (!ids.length) continue;
      // By publication, as the Briefing counts: a post read late is not news of the day it was read.
      const ts = postTime(d);
      const ageDays = Math.floor((now - ts) / dayMs);
      if (ageDays < 0 || ageDays >= 7) continue;
      for (const id of ids) {
        const arr = series.get(id) ?? Array.from({ length: 7 }, () => 0);
        arr[6 - ageDays] = (arr[6 - ageDays] ?? 0) + 1;
        series.set(id, arr);
      }
    }
    return series;
  }, [posts]);
  const lastReport = useMemo(() => lastReports(posts), [posts]);
  // Parsing a new URL also rebuilds the facets. Defer the whole search snapshot so typing
  // can reuse the previous list while the input and browser URL update immediately.
  const search = useDeferredValue(state);
  // `search` reads the live repository, so `drones` (which changes with it) is a dependency:
  // without it an import, merge or sync leaves the list showing the catalogue as it was.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const found = useMemo(() => repo.search(search.q, search.facets), [repo, drones, search]);
  // The evidence counts are of what the other filters leave, so each says what choosing it shows.
  const evidence = useMemo(() => evidenceCounts(found), [found]);
  const results = useMemo(
    () => (search.evidence ? found.filter((d) => evidenceOf(d).level === search.evidence) : found),
    [found, search],
  );
  // Only the cards carry pictures, and grouping them reads every post.
  const linked = useLinkedPictures(view === "cards");
  const pictures = useMemo(
    () => (view === "cards" ? withAllLinked(picturesBySystem(posts), linked, drones) : undefined),
    [view, posts, linked, drones],
  );
  const sorted = useMemo(() => {
    const { sort } = search;
    const byName = (a: Drone, b: Drone) => names.of(a).localeCompare(names.of(b));
    const list = [...results];
    if (sort === "name") list.sort(byName);
    else if (sort === "updated") list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    else if (sort === "reported")
      list.sort((a, b) => (lastReport.get(b.id) ?? "").localeCompare(lastReport.get(a.id) ?? ""));
    else if (sort === "evidence")
      list.sort(
        (a, b) =>
          evidenceOf(b).confirmed - evidenceOf(a).confirmed ||
          evidenceOf(b).figures - evidenceOf(a).figures ||
          byName(a, b),
      );
    else list.sort((a, b) => a.domain.localeCompare(b.domain) || byName(a, b));
    return list;
  }, [results, search, lastReport, names]);
  const active = useMemo(
    () => activeFilters(f, setF, (k) => opts.makers.label.get(k) ?? k),
    [f, setF, opts],
  );
  // One consensus pass per entry, not one per row render.
  const headlines = useMemo(() => new Map(drones.map((d) => [d.id, headlineFigure(d)])), [drones]);
  // A list found by a figure shows that figure, so each row says why it is there.
  const asked = useMemo(() => {
    const filters = parseFigureFilters(search.facets.figures);
    const { confirmedFigures } = search.facets;
    if (!filters.length) return undefined;
    return new Map(
      results.map((d) => [
        d.id,
        filters.flatMap((x): HeadlineFigure[] => {
          const figure = measuredFigure(d, x.measure, confirmedFigures);
          return figure ? [figure.shown] : [];
        }),
      ]),
    );
  }, [results, search]);
  const figuresOf = useCallback(
    (d: Drone): readonly HeadlineFigure[] => {
      const headline = headlines.get(d.id);
      return asked?.get(d.id) ?? (headline ? [headline] : []);
    },
    [asked, headlines],
  );

  const columns = useMemo<Column<Drone>[]>(
    () => [
      {
        id: "system",
        header: "System",
        cell: (d) => <SystemName d={d} />,
      },
      {
        id: "origin",
        header: "Origin",
        width: "6rem",
        cell: (d) => <CountryBadge code={d.origin} />,
      },
      {
        id: "headline",
        header: asked ? "Figures asked for" : "Headline figure",
        width: "30%",
        cell: (d) => <Headline figures={figuresOf(d)} />,
      },
      {
        id: "evidence",
        header: "Evidence",
        width: "9.5rem",
        className: "whitespace-nowrap text-xs",
        cell: (d) => <EvidenceCell d={d} />,
      },
      {
        id: "reports",
        header: "7-day reports",
        width: "8rem",
        className: "whitespace-nowrap font-mono text-xs",
        cell: (d) => <WeekReports series={reportSeries.get(d.id)} />,
      },
      {
        id: "updated",
        header: "Last report",
        width: "7.5rem",
        className: "whitespace-nowrap font-mono text-xs text-muted-foreground",
        cell: (d) => <TimeAgo iso={lastReport.get(d.id)} />,
      },
    ],
    [reportSeries, lastReport, asked, figuresOf],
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
          card={(d) => <SystemRow d={d} figures={figuresOf(d)} reported={lastReport.get(d.id)} />}
        />
      ) : (
        <CardGrid>
          {sorted.map((d) => (
            <CatalogCard key={d.id} d={d} pictures={pictures?.get(d.id)} asked={asked?.get(d.id)} />
          ))}
        </CardGrid>
      ),
    [view, columns, sorted, figuresOf, asked, lastReport, pictures],
  );

  // The repositories fill asynchronously after SSR; until then every list reads empty, which
  // would read as a legitimately empty catalog. Hold a loading state instead.
  if (!attached) return <Loading label="Loading catalog…" />;

  // Chosen filters are never hidden: the group opens when one of its own is on.
  const moreActive =
    f.fiberOnly ||
    [f.operators, f.bands, f.ieeeBands, f.propulsionIds, f.installationIds].some((x) => x.length);

  const toggleIn = (key: ListFacet) => (v: string) =>
    changeF((now) => {
      const values: string[] = now[key];
      return { [key]: values.includes(v) ? values.filter((x) => x !== v) : [...values, v] };
    });

  return (
    <div className="space-y-4">
      <PageTitle subtitle="What each system can do, and how much of it is confirmed.">
        Systems catalog
      </PageTitle>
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
              label="Type"
              options={SCOPE_OPTIONS}
              value={f.scope}
              onToggle={toggleIn("scope")}
              render={(o) =>
                `${scopeLabel(o)} ${opts.scopeCounts[o as keyof typeof opts.scopeCounts]}`
              }
            />
            <FacetGroup
              label={`Role (known for ${drones.length - (opts.roleCounts["none"] ?? 0)})`}
              options={ROLE_OPTIONS.filter((r) => opts.roleCounts[r] || f.roles.includes(r))}
              value={f.roles}
              onToggle={toggleIn("roles")}
              render={(o) => `${roleLabel(o)} ${opts.roleCounts[o] ?? 0}`}
              limit={ROLE_OPTIONS.length}
            />
            <FigureFilters
              value={f.figures}
              confirmedOnly={f.confirmedFigures}
              known={opts.figures}
              onBound={(measure, side, n) =>
                changeF((now) => ({
                  figures: withBound(parseFigureFilters(now.figures), measure, side, n).map(
                    formatFigureFilter,
                  ),
                }))
              }
              onConfirmedOnly={(confirmedFigures) => changeF(() => ({ confirmedFigures }))}
            />
            <FacetGroup
              label="Country of origin"
              options={opts.origin}
              value={f.origin}
              onToggle={toggleIn("origin")}
              render={(o) => <CountryBadge code={o} />}
              searchText={countryText}
            />
            <FacetGroup
              label="Maker"
              options={opts.makers.keys}
              value={f.makers}
              onToggle={toggleIn("makers")}
              render={(o) => opts.makers.label.get(o) ?? o}
              searchText={(o) => opts.makers.label.get(o) ?? o}
              limit={8}
            />
            <MoreFilters active={moreActive}>
              <FacetGroup
                label={`Battlefield operator (known for ${opts.known.operators})`}
                options={opts.operators}
                value={f.operators}
                onToggle={toggleIn("operators")}
                render={(o) => <CountryBadge code={o} />}
                searchText={countryText}
              />
              <FacetGroup
                label={`RF band (known for ${opts.known.rf})`}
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
                label={`Propulsion family (known for ${opts.known.propulsion})`}
                options={opts.families}
                value={f.propulsionIds}
                onToggle={toggleIn("propulsionIds")}
                render={(o) => (o === "none" ? `Not stated ${opts.familyCounts[o] ?? 0}` : o)}
                searchText={familyLabel}
              />
              <FacetGroup
                label={`Installation (known for ${opts.known.installation})`}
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
            </MoreFilters>
          </>
        }
      >
        <div className="space-y-3 rounded-lg border border-border bg-card p-(--panel-pad)">
          <SearchInput
            label="Search systems"
            value={q}
            onChange={setQ}
            placeholder="Search Geran, Герань, Shahed, Kometa, NVIDIA…"
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div role="group" aria-label="Evidence" className="mr-auto flex flex-wrap gap-1.5">
              <FilterChip pressed={!state.evidence} onClick={() => setEvidence(undefined)}>
                All {found.length.toLocaleString("en-US")}
              </FilterChip>
              {EVIDENCE_LEVELS.map((level) => (
                <FilterChip
                  key={level}
                  pressed={state.evidence === level}
                  onClick={() => setEvidence(state.evidence === level ? undefined : level)}
                >
                  {EVIDENCE_LABEL[level]} {evidence[level].toLocaleString("en-US")}
                </FilterChip>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* The pressed chip shows the number; this says it when a filter changes it. */}
              <p className="sr-only" role="status">
                {sorted.length.toLocaleString("en-US")} {sorted.length === 1 ? "system" : "systems"}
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
                <option value="evidence">Sort: most confirmed</option>
                <option value="domain">Sort: domain</option>
              </Select>
              {view === "cards" && <ImageBlurToggle />}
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
          <ActiveFilters filters={active} onClearAll={clearFacets} />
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
              or import the reference catalog under{" "}
              <Link to="/operations" hash="catalog-upkeep" className="text-primary underline">
                Operations
              </Link>
              .
            </EmptyState>
          )
        ) : (
          resultList
        )}
      </FilterLayout>
    </div>
  );
}

import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { organisationIndex } from "@/entities/drone/organisation-country";
import { formatMoney } from "@/entities/normalization/money-format";
import { deals, totals, type Deal } from "@/entities/procurement/deals";
import {
  supplierCountry,
  supplierCountryStands,
  supplierWitnesses,
} from "@/entities/procurement/display";
import { contractsForDrone } from "@/entities/procurement/match";
import type { Procurement } from "@/entities/procurement/types";
import { useProcurements } from "@/shared/infra/use-procurements";
import { useAttached, useDrones, useSystemNames } from "@/shared/infra/use-services";
import { countryText } from "@/entities/normalization/country";
import { CountryBadge } from "@/shared/ui/country-badge";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SearchInput } from "@/shared/ui/fields";
import {
  ActiveFilters,
  FacetGroup,
  FilterChip,
  FilterLayout,
  type ActiveFilter,
} from "@/shared/ui/filters";
import { Btn, EmptyState, Loading, PageFigures, PageTitle } from "@/shared/ui/primitives";
import { useRememberedSearch } from "@/shared/ui/remembered";
import {
  Amount,
  Announced,
  Buyer,
  DealCard,
  DealReports,
  Outlets,
  Supplier,
  What,
  type DealContext,
} from "./deal-row";
import {
  AMOUNTS_FROM,
  asBuyerKey,
  buyerNames,
  DEAL_TABS,
  fromProcurementSearchParams,
  isParties,
  matchesDeal,
  procurementFacets,
  tabOf,
  toProcurementSearchParams,
  type DealReading,
  type DealTab,
  type ProcurementState,
} from "./procurement-state";
import { useReportDates } from "./use-report-dates";

const TAB: Record<DealTab, { label: string; about: string }> = {
  contract: { label: "Contracts", about: "Orders and awards with both a supplier and a buyer." },
  budget: { label: "Budgets", about: "Money set aside or asked for, with no contract named." },
  aid: { label: "Donations", about: "Aid, grants and donations." },
  valuation: { label: "Valuations", about: "What a company is worth, or what was invested in it." },
  other: {
    label: "Other",
    about: "Sums that are none of these: production rates, revenue, damage, pay.",
  },
  unstated: { label: "Not stated", about: "The report does not say what kind of sum it is." },
  incomplete: {
    label: "Incomplete",
    about: "Contracts whose report names no supplier or no buyer. In no sum.",
  },
};

const FROM_LABEL: Record<string, string> = {
  "1000000": "1 million",
  "10000000": "10 million",
  "100000000": "100 million",
  "1000000000": "1 billion",
};

const STAGE_LABEL: Record<string, string> = { signed: "Signed", open: "Not signed yet" };

type ListKey = "countries" | "currencies" | "buyers" | "years" | "stages";

function dealColumns(tab: DealTab, ctx: DealContext): Column<Deal>[] {
  return [
    {
      id: "supplier",
      header: isParties(tab) ? "Supplier" : "Organisation",
      width: "25%",
      cell: (d) => <Supplier d={d} tab={tab} ctx={ctx} />,
    },
    {
      id: "buyer",
      header: isParties(tab) ? "Buyer" : "Buyer or recipient",
      width: "23%",
      cell: (d) => <Buyer d={d} tab={tab} />,
    },
    {
      id: "what",
      header: "What",
      width: "18%",
      cell: (d) => <What d={d} drones={ctx.drones} />,
    },
    {
      id: "amount",
      header: "Amount",
      width: "12%",
      className: "font-mono text-primary",
      cell: (d) => <Amount d={d} />,
    },
    {
      id: "announced",
      header: "Announced",
      width: "14%",
      className: "font-mono text-xs",
      cell: (d) => <Announced d={d} read={ctx.read} />,
    },
    {
      id: "outlets",
      header: "Outlets",
      width: "8%",
      align: "right",
      cell: (d) => <Outlets d={d} />,
    },
  ];
}

/** The contracts in view as three figures. A sum is of one currency, and says how many it covers. */
function contractFigures(contracts: readonly Deal[], incomplete: number, read: DealReading) {
  const [sum] = totals(contracts);
  const undated = contracts.filter((d) => !d.agreedAt && !read.reportedAt(d.contract)).length;
  return [
    { label: "Contracts", value: contracts.length },
    ...(sum
      ? [
          {
            label: `Sum of ${sum.deals} signed in ${sum.currency}`,
            value: formatMoney(sum.amount, sum.currency),
          },
        ]
      : []),
    { label: "Lack a party", value: incomplete },
    ...(undated ? [{ label: "Lack a date", value: undated }] : []),
  ];
}

export function ProcurementPage({
  url,
  setUrl,
}: {
  url: Record<string, string>;
  setUrl: (next: Record<string, string>) => void;
}) {
  const procurements = useProcurements();
  const drones = useDrones();
  const shownNames = useSystemNames();
  const attached = useAttached();
  useRememberedSearch("procurement", url, setUrl);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const state = useMemo(() => fromProcurementSearchParams(url), [url]);
  const orgs = useMemo(() => organisationIndex(drones), [drones]);
  const witnesses = useMemo(() => supplierWitnesses(procurements), [procurements]);
  const reportDates = useReportDates(procurements);
  const system = useMemo(
    () =>
      state.system
        ? drones.find((d) => d.id === state.system || d.viewOf?.includes(state.system))
        : undefined,
    [drones, state.system],
  );
  const read = useMemo<DealReading>(() => {
    // The dossier lists the contracts of all the entries it merges, by id and by name; so does this.
    const ofSystem = new Set(
      system
        ? [system.id, ...(system.viewOf ?? [])].flatMap((id) =>
            contractsForDrone(procurements, { ...system, id }, drones).map((p) => p.id),
          )
        : [],
    );
    return {
      // The facet and the filter read the country the row shows, so a chip and a row agree.
      country: (p: Procurement) => {
        const s = supplierCountry(p, orgs, witnesses);
        return supplierCountryStands(s) ? s.country : undefined;
      },
      reportedAt: (p: Procurement) =>
        p.announcedAt ?? (p.sourceId ? reportDates[p.sourceId] : undefined),
      ofSystem: (p: Procurement) => ofSystem.has(p.id),
      nameOf: shownNames.of,
    };
  }, [orgs, witnesses, reportDates, procurements, system, drones, shownNames]);
  // One row per deal: the same contract told by five outlets is one contract, counted.
  const grouped = useMemo(() => deals(procurements), [procurements]);
  const all = useMemo(() => {
    const when = (d: Deal) => read.reportedAt(d.contract) ?? d.contract.createdAt;
    return [...grouped].sort((a, b) => when(b).localeCompare(when(a)));
  }, [grouped, read]);
  const names = useMemo(() => buyerNames(all), [all]);
  const byTab = useMemo(() => {
    const tabs = new Map<DealTab, Deal[]>(DEAL_TABS.map((t) => [t, []]));
    for (const d of all) if (matchesDeal(d, state, read)) tabs.get(tabOf(d))!.push(d);
    return tabs;
  }, [all, state, read]);
  const facets = useMemo(
    () =>
      procurementFacets(
        all.filter((d) => tabOf(d) === state.tab),
        read,
      ),
    [all, state.tab, read],
  );
  const rows = byTab.get(state.tab)!;
  const matching = [...byTab.values()].reduce((n, list) => n + list.length, 0);
  const context: DealContext = {
    drones,
    orgs,
    witnesses,
    read,
    open,
    toggle: (id) =>
      setOpen((was) => {
        const next = new Set(was);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
  };

  const setState = (next: ProcurementState) => setUrl(toProcurementSearchParams(next));
  const toggle = (key: ListKey, value: string) => {
    // A buyer in an older link is written as its name; the chip holds its key.
    const values = key === "buyers" ? state.buyers.map(asBuyerKey) : state[key];
    setState({
      ...state,
      [key]: values.includes(value) ? values.filter((v) => v !== value) : [...values, value],
    });
  };
  // Clearing filters keeps the search text: the box shows it, and it is cleared from there.
  const cleared = { ...fromProcurementSearchParams({}), tab: state.tab };
  const clearFilters = () => setState({ ...cleared, q: state.q });
  const buyers = state.buyers.map(asBuyerKey);
  const buyerLabel = (key: string) =>
    names.get(key) ?? key.replace(/^[^:]*:/, "").replace(/_/g, " ");
  const systemName = system ? shownNames.of(system) : state.system;
  const chips = (key: ListKey, values: string[], label: (v: string) => string): ActiveFilter[] =>
    values.map((v) => ({
      id: `${key}-${v}`,
      label: key === "countries" ? <CountryBadge code={v} /> : label(v),
      text: key === "countries" ? countryText(v) : label(v),
      clear: () => toggle(key, v),
    }));
  const active: ActiveFilter[] = [
    ...(state.system
      ? [
          {
            id: "system",
            label: `System: ${systemName}`,
            text: `system ${systemName}`,
            clear: () => setState({ ...state, system: "" }),
          },
        ]
      : []),
    ...chips("years", state.years, (v) => v),
    ...chips("buyers", buyers, buyerLabel),
    ...chips("countries", state.countries, (v) => v),
    ...(state.from
      ? [
          {
            id: "from",
            label: `From ${FROM_LABEL[state.from]}`,
            text: `amount from ${FROM_LABEL[state.from]}`,
            clear: () => setState({ ...state, from: "" }),
          },
        ]
      : []),
    ...chips("currencies", state.currencies, (v) => v),
    ...chips("stages", state.stages, (v) => STAGE_LABEL[v] ?? v),
  ];
  const contracts = byTab.get("contract")!;
  const incomplete = byTab.get("incomplete")!.length;
  const [sum, ...otherSums] = totals(contracts);
  const elsewhere = DEAL_TABS.filter((t) => t !== state.tab && byTab.get(t)!.length > 0);

  if (!attached) return <Loading label="Loading contracts…" />;
  return (
    <div className="space-y-4">
      <PageTitle
        subtitle="Contracts and other sums that the reports state, sorted by what the sum is."
        aside={
          all.length > 0 && <PageFigures items={contractFigures(contracts, incomplete, read)} />
        }
      >
        Procurement
      </PageTitle>
      {sum && (
        <p className="max-w-[80ch] text-xs text-muted-foreground">
          The sum adds the contracts with both parties that a report says are signed, amounts as
          stated, ceilings and options included. The largest is{" "}
          {formatMoney(sum.largest, sum.currency)}.
          {otherSums.length > 0 &&
            ` In other currencies: ${otherSums
              .map((t) => `${formatMoney(t.amount, t.currency)} (${t.deals})`)
              .join(", ")}.`}
        </p>
      )}
      <FilterLayout
        activeCount={active.length}
        onClear={clearFilters}
        resultLabel={`Show ${rows.length} ${rows.length === 1 ? "row" : "rows"}`}
        filters={
          <>
            <FacetGroup
              label="Year"
              options={facets.years}
              value={state.years}
              onToggle={(v) => toggle("years", v)}
              limit={6}
            />
            <FacetGroup
              label="Buyer"
              options={facets.buyers}
              value={buyers}
              onToggle={(v) => toggle("buyers", v)}
              render={buyerLabel}
              searchText={buyerLabel}
              limit={8}
            />
            <FacetGroup
              label="Amount from, in the deal's own currency"
              options={AMOUNTS_FROM}
              value={state.from ? [state.from] : []}
              onToggle={(v) => setState({ ...state, from: state.from === v ? "" : v })}
              render={(v) => FROM_LABEL[v]}
            />
            {isParties(state.tab) && (
              <FacetGroup
                label="Status, where the report says"
                options={Object.keys(STAGE_LABEL)}
                value={state.stages}
                onToggle={(v) => toggle("stages", v)}
                render={(v) => STAGE_LABEL[v]}
              />
            )}
            <FacetGroup
              label="Supplier country"
              options={facets.countries}
              value={state.countries}
              onToggle={(v) => toggle("countries", v)}
              render={(v) => <CountryBadge code={v} />}
              searchText={countryText}
            />
            <FacetGroup
              label="Currency"
              options={facets.currencies}
              value={state.currencies}
              onToggle={(v) => toggle("currencies", v)}
            />
          </>
        }
      >
        <SearchInput
          label="Search contracts"
          value={state.q}
          onChange={(q) => setState({ ...state, q })}
          placeholder="Company, buyer, programme, system, amount…"
        />
        <div role="group" aria-label="Kind of sum" className="flex flex-wrap gap-1.5">
          {DEAL_TABS.map((t) => (
            <FilterChip
              key={t}
              pressed={state.tab === t}
              onClick={() => setState({ ...state, tab: t })}
            >
              {TAB[t].label} ({byTab.get(t)!.length})
            </FilterChip>
          ))}
        </div>
        <ActiveFilters filters={active} onClearAll={clearFilters} />
        <p className="text-xs text-muted-foreground" role="status">
          {rows.length} {rows.length === 1 ? "row" : "rows"}. {TAB[state.tab].about}
        </p>
        {rows.length > 0 ? (
          <DataTable
            label={TAB[state.tab].label}
            columns={dealColumns(state.tab, context)}
            rows={rows}
            rowKey={(d) => d.contract.id}
            tableFrom="5xl"
            testId="procurement-table"
            cardTestId="procurement-cards"
            card={(d) => <DealCard d={d} tab={state.tab} ctx={context} />}
            below={(d) => (open.has(d.contract.id) ? <DealReports d={d} read={read} /> : null)}
          />
        ) : !procurements.length ? (
          <EmptyState
            action={
              <Link to="/sources" className="text-primary hover:underline">
                Go to sources
              </Link>
            }
          >
            No procurement records yet. Contracts are extracted when a post carries a contract,
            grant or production deal; run a source sync to populate them.
          </EmptyState>
        ) : (
          <EmptyState
            action={
              matching > 0 ? (
                <span className="flex flex-wrap justify-center gap-x-4 gap-y-1">
                  {elsewhere.map((t) => (
                    <Btn key={t} variant="link" onClick={() => setState({ ...state, tab: t })}>
                      {TAB[t].label} ({byTab.get(t)!.length})
                    </Btn>
                  ))}
                </span>
              ) : (
                <Btn variant="link" onClick={() => setState(cleared)}>
                  Clear search and filters
                </Btn>
              )
            }
          >
            {matching > 0
              ? `Nothing under ${TAB[state.tab].label} matches this view, but other kinds do.`
              : "Nothing matches this view."}
          </EmptyState>
        )}
      </FilterLayout>
    </div>
  );
}

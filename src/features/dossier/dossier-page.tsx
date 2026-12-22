import { FileText, ListFilter, Tags } from "lucide-react";
import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { ExternalSourceLink } from "@/shared/ui/links";
import { OriginControl } from "./origin-control";
import { ScopeBadge } from "./scope-badge";
import { CountryBadge } from "@/shared/ui/country-badge";
import { Panel, PageTitle, Tag, Loading } from "@/shared/ui/primitives";
import {
  useDrones,
  useServices,
  useAttached,
  useDispatches,
  useHydrated,
} from "@/shared/infra/use-services";
import { useProcurements } from "@/shared/infra/use-procurements";
import { resolveRelations } from "@/entities/drone/system-hierarchy";
import { canonicalId, retiredInForce } from "@/entities/drone/identity-group";
import { payloadSpecs, sensorSpecs } from "@/entities/drone/observations";
import { contractsForDrone } from "@/entities/procurement/match";
import { ActivityPanel } from "./activity-panel";
import { EventsPanel } from "./events-panel";
import { DossierImages } from "./removed-images";
import { ImagesPanel } from "./images-panel";
import { FamilyBreadcrumb, SystemRelationsPanel } from "./system-relations-panel";
import { aliasQueueCounts } from "@/entities/drone/alias-standing";
import { TimeAgo } from "@/shared/ui/time-ago";
import { useSourceProfiles } from "./source-profiles";
import { reportCoverage } from "./report-coverage";
import { SourceCoverage } from "./source-coverage";
import { RelatedPanel } from "./related-panel";
import { useRelatedIntel } from "@/shared/ui/intel-graph";
import { AddSpecForm } from "./add-spec-form";
import { AliasRegistry } from "./alias-registry";
import { DossierNav, SectionLink } from "./dossier-navigation";
import { DeleteSystem } from "./delete-system";
import { MergedEntries } from "./merged-entries";
import { DossierSummary } from "./dossier-summary";
import { SpecTable } from "./spec-table";
import { RfPanel } from "./rf-panel";
import { SupplyPanel } from "./supply-panel";
import { ContractsPanel } from "./contracts-panel";
import { PayloadsPanel } from "./payloads-panel";
import { SensorsPanel } from "./sensors-panel";
import { CounterpartsPanel } from "./counterparts-panel";
import { EvolutionTimeline } from "./evolution-timeline";
import { ClaimTimeline } from "./claim-timeline";
import { MobileDock } from "./mobile-dock";
import { RetiredNotice } from "./retired-notice";

import { DOSSIER_SECTIONS, DOSSIER_TABS, dossierTab } from "./dossier-sections";
function useDossierTab(id: string, loaded: boolean) {
  const hash = useLocation({ select: (l) => l.hash });
  const hydrated = useHydrated();
  const target = hydrated ? hash.replace(/^#+/, "") : "";
  // Bookmarks can resolve before the async store attaches. Scroll once the panel exists.
  useEffect(() => {
    if (!loaded || !target) return;
    if (DOSSIER_SECTIONS.some((s) => s.id === target && s.id !== "overview")) {
      // A table measures its frame before it draws a row, and that second render comes after this
      // effect: scrolling now would stop short by the height of every table above the section.
      const frame = requestAnimationFrame(() =>
        document.getElementById(target)?.scrollIntoView({ block: "start" }),
      );
      return () => cancelAnimationFrame(frame);
    }
    if (DOSSIER_TABS.some((tab) => tab.id === target)) {
      window.scrollTo(0, 0);
    }
    return undefined;
  }, [target, loaded, id]);
  return dossierTab(target);
}

export function DossierPage({ id }: { id: string }) {
  const drones = useDrones();
  const procurements = useProcurements();
  const svc = useServices();
  const attached = useAttached();
  // A link to an entry that was merged into another opens the entry it answers to.
  const stored = svc.drones.list();
  const shown = useMemo(() => canonicalId(id, new Map(stored.map((x) => [x.id, x]))), [id, stored]);
  const d = drones.find((x) => x.id === shown);
  const tab = useDossierTab(shown, !!d);
  const overview = tab === "overview";
  const relatedIntel = useRelatedIntel(shown, { enabled: overview || tab === "intelligence" });
  const dispatches = useDispatches();
  const profiles = useSourceProfiles();
  const coverage = useMemo(
    () => (d ? reportCoverage(d, dispatches, profiles) : null),
    [d, dispatches, profiles],
  );
  // Counterparts read through the one reader of relations, typed and legacy alike.
  const counterparts = useMemo(
    () =>
      d
        ? resolveRelations(d, drones)
            .filter((e) => e.kind === "counterpart_to")
            .map((e) => e.target)
        : [],
    [d, drones],
  );
  // The payload and sensor panels read the observations and the figures: a report's list of
  // what a system carries, and the specs that measure it.
  const payloadFacts = d && tab === "specifications" ? payloadSpecs(d) : [];
  const sensorFacts = d && tab === "specifications" ? sensorSpecs(d) : [];
  const contracts = d && tab === "procurement" ? contractsForDrone(procurements, d) : [];

  // An entry the system retired is left out of the view; the page says so and offers the way back.
  const retired = !d && attached ? svc.drones.get(shown) : undefined;
  if (retired && retiredInForce(retired)) return <RetiredNotice drone={retired} />;
  if (!d || !coverage)
    return attached ? (
      <p className="text-muted-foreground">
        System not found.{" "}
        <Link to="/catalog" className="text-primary">
          Back to catalog
        </Link>
      </p>
    ) : (
      // The repositories fill asynchronously after SSR; "not found" is only a verdict once the
      // store has actually been read.
      <Loading label="Loading system…" />
    );
  const counts = aliasQueueCounts(d.aliasClaims ?? []);
  const addSpec = <AddSpecForm droneId={d.id} droneName={d.name} specs={d.specs} />;
  return (
    <DossierImages>
      <div
        key={shown}
        className="space-y-4 [--panel-scroll-offset:calc(var(--app-header-height)+56px)]"
      >
        <div className="space-y-2">
          <PageTitle
            className="items-start [overflow-wrap:anywhere]"
            aside={<DeleteSystem key={d.id} drone={d} />}
          >
            {d.name} {d.cyrillic && <span className="text-muted-foreground">{d.cyrillic}</span>}
          </PageTitle>

          <div className="flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
            <Tag tone="primary">{d.domain}</Tag>
            <OriginControl drone={d} />
            <ScopeBadge drone={d} />
            {d.manufacturer &&
              !d.organizationLinks?.some(
                (l) =>
                  l.role === "manufacturer" &&
                  l.name.toLowerCase() === d.manufacturer?.toLowerCase(),
              ) && (
                <Tag tone="accent" caps={false} mono={false}>
                  Manufacturer: {d.manufacturer}
                </Tag>
              )}
            {d.organizationLinks?.map((link) => (
              <Tag
                key={`${link.organizationId}-${link.role}`}
                tone="accent"
                caps={false}
                mono={false}
              >
                {link.role}: {link.name}
                {link.country ? ` (${link.country})` : ""}
              </Tag>
            ))}
            {d.operators.map((o) => (
              <Tag key={o} tone="accent" caps={false} mono={false}>
                Operator <CountryBadge code={o} />
              </Tag>
            ))}
            <Tag caps={false}>Propulsion {d.propulsion}</Tag>
            <div className="sm:ml-auto font-mono text-xs text-muted-foreground">
              Latest loaded report{" "}
              <span className="text-foreground">
                {coverage.last ? <TimeAgo iso={coverage.last} /> : "none"}
              </span>
            </div>
          </div>

          <div className="mt-1">
            <FamilyBreadcrumb drone={d} catalog={drones} />
          </div>
          <MergedEntries drone={d} />

          {d.reference && (
            <p className="mt-2 font-mono text-xs text-muted-foreground">
              <span data-testid="reference-link">
                <ExternalSourceLink href={d.reference.url}>
                  {d.reference.url.includes("wikipedia.org")
                    ? "Wikipedia, CC BY-SA 4.0"
                    : "Wikidata"}
                </ExternalSourceLink>
              </span>
            </p>
          )}
        </div>

        <DossierNav active={tab} />
        <div hidden={!overview}>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <Panel
                icon={FileText}
                title="Intelligence brief"
                right={
                  coverage.specSources <= 1 &&
                  d.specs.some((s) => s.claims.length) && (
                    <Tag tone="warning">
                      {coverage.specSources ? "Single" : "No"} specification source
                    </Tag>
                  )
                }
              >
                <DossierSummary drone={d} svc={svc} />
              </Panel>
              {overview && (
                <>
                  <Panel
                    icon={ListFilter}
                    title="Key specifications"
                    right={<SectionLink id="specs">View all</SectionLink>}
                  >
                    <SpecTable drone={d} catalog={drones} preview />
                    {addSpec}
                  </Panel>
                  <EventsPanel events={d.reportedEvents} preview />
                </>
              )}
            </div>
            {overview && (
              <div className="min-w-0 space-y-4">
                <ImagesPanel drone={d} preview />
                <SourceCoverage coverage={coverage} />
                <RelatedPanel edges={relatedIntel?.edges ?? []} preview />
                <Panel
                  icon={Tags}
                  title="Alias registry"
                  right={<SectionLink id="aliases">Show</SectionLink>}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm [overflow-wrap:anywhere]">
                    {d.name}
                    <Tag tone="primary">Canonical</Tag>
                  </div>
                  <p className="mt-2 font-mono text-xs text-muted-foreground">
                    {d.aliases.length} registered · {counts.waiting} waiting · {counts.setAside} set
                    aside
                  </p>
                </Panel>
              </div>
            )}
          </div>
        </div>
        {tab === "specifications" && (
          <>
            <Panel id="specs" icon={ListFilter} title="Consensus specifications">
              <SpecTable drone={d} catalog={drones} />
              {addSpec}
            </Panel>
            <div className="grid items-start gap-4 lg:grid-cols-3">
              <PayloadsPanel drone={d} payloadFacts={payloadFacts} />
              <SensorsPanel drone={d} sensorFacts={sensorFacts} />
              <RfPanel drone={d} />
            </div>
          </>
        )}
        {tab === "media" && <ImagesPanel drone={d} />}
        {tab === "identity" && (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <AliasRegistry drone={d} catalog={drones} />
            <SystemRelationsPanel drone={d} catalog={drones} />
          </div>
        )}
        {tab === "intelligence" && (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <RelatedPanel edges={relatedIntel?.edges ?? []} />
            <div className="min-w-0 space-y-4">
              <CounterpartsPanel drone={d} counterparts={counterparts} />
              <ActivityPanel activity={d.activity} />
            </div>
          </div>
        )}
        {tab === "procurement" && (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <SupplyPanel drone={d} />
            <ContractsPanel drone={d} contracts={contracts} drones={drones} />
          </div>
        )}
        {tab === "history" && (
          <>
            <EventsPanel events={d.reportedEvents} systemId={d.id} />
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <EvolutionTimeline drone={d} />
              <ClaimTimeline drone={d} />
            </div>
          </>
        )}
        <div className="h-14 sm:hidden" />
        <MobileDock drone={d} counterparts={counterparts} />
      </div>
    </DossierImages>
  );
}

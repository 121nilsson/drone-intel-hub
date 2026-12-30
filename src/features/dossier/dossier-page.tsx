import { FileText, ListFilter } from "lucide-react";
import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ExternalSourceLink } from "@/shared/ui/links";
import { OriginControl } from "./origin-control";
import { RoleQuotes } from "./role-tags";
import { ScopeBadge, ScopeQuotes } from "./scope-badge";
import { Panel, PageTitle, Tag, Loading } from "@/shared/ui/primitives";
import {
  useDrones,
  useServices,
  useAttached,
  useDispatches,
  useHydrated,
  useSystemNames,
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
import { bestCounterpart } from "@/entities/drone/best-counterpart";
import { whatItIs } from "@/entities/drone/what-it-is";
import { TimeAgo } from "@/shared/ui/time-ago";
import { latestReport } from "./report-coverage";
import { WhoSaysSo } from "./who-says-so";
import { RelatedPanel, StrongestLinks } from "./related-panel";
import { CapabilitiesPanel } from "./capabilities-panel";
import { HeaderActions } from "./header-actions";
import { useRelatedIntel } from "@/shared/ui/intel-graph";
import { AddSpecForm } from "./add-spec-form";
import { AliasRegistry } from "./alias-registry";
import { DossierNav } from "./dossier-navigation";
import { DeleteSystem } from "./delete-system";
import { MergedEntries } from "./merged-entries";
import { BriefDate, DossierSummary } from "./dossier-summary";
import { SpecTable } from "./spec-table";
import { RfPanel } from "./rf-panel";
import { SupplyPanel } from "./supply-panel";
import { ContractsPanel } from "./contracts-panel";
import { PayloadsPanel } from "./payloads-panel";
import { SensorsPanel } from "./sensors-panel";
import { CounterpartsPanel } from "./counterparts-panel";
import { PictureTimeline } from "./picture-timeline";
import { MobileDock } from "./mobile-dock";
import { RetiredNotice } from "./retired-notice";

import { DOSSIER_SECTIONS, DOSSIER_TABS, dossierTab, dossierTarget } from "./dossier-sections";
function useDossierTab(id: string, loaded: boolean) {
  const hash = useLocation({ select: (l) => l.hash });
  const hydrated = useHydrated();
  const target = hydrated ? dossierTarget(hash) : "";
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
  const names = useSystemNames();
  // A link to an entry that was merged into another opens the entry it answers to.
  const stored = svc.drones.list();
  const shown = useMemo(() => canonicalId(id, new Map(stored.map((x) => [x.id, x]))), [id, stored]);
  const d = drones.find((x) => x.id === shown);
  const tab = useDossierTab(shown, !!d);
  const overview = tab === "overview";
  const relatedIntel = useRelatedIntel(shown, { enabled: overview || tab === "intelligence" });
  const dispatches = useDispatches();
  // The page holds the newest posts, so the newest of them about the system is its latest report.
  const latest = useMemo(() => (d ? latestReport(d, dispatches) : ""), [d, dispatches]);
  const [deleting, setDeleting] = useState<string>();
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
  const counterpart = useMemo(
    () => (d ? bestCounterpart(d, counterparts) : undefined),
    [d, counterparts],
  );
  const contracts = d && tab === "procurement" ? contractsForDrone(procurements, d, drones) : [];

  // An entry the system retired is left out of the view; the page says so and offers the way back.
  const retired = !d && attached ? svc.drones.get(shown) : undefined;
  if (retired && retiredInForce(retired)) return <RetiredNotice drone={retired} />;
  if (!d)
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
  const original = names.original(d.id);
  return (
    <DossierImages>
      <div
        key={shown}
        className="space-y-4 [--panel-scroll-offset:calc(var(--app-header-height)+56px)]"
      >
        <div className="flex items-start gap-3 sm:gap-5">
          <ImagesPanel drone={d} preview />
          <div className="min-w-0 flex-1 space-y-2">
            <PageTitle
              className="items-start [overflow-wrap:anywhere]"
              aside={
                <HeaderActions
                  drone={d}
                  counterpart={counterpart}
                  onDelete={() => setDeleting(d.id)}
                />
              }
            >
              {names.of(d)} {original && <span className="text-muted-foreground">{original}</span>}
            </PageTitle>
            <p className="max-w-3xl text-sm text-muted-foreground">{whatItIs(d)}</p>

            <div className="flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
              <OriginControl drone={d} />
              <ScopeBadge drone={d} />
              {d.propulsion !== "Unknown" && <Tag>Propulsion: {d.propulsion}</Tag>}
              {latest && (
                <span className="text-xs text-muted-foreground">
                  Latest report <TimeAgo iso={latest} className="text-foreground" />
                </span>
              )}
              {d.reference && (
                <span data-testid="reference-link" className="text-xs">
                  <ExternalSourceLink href={d.reference.url}>
                    {d.reference.url.includes("wikipedia.org")
                      ? "Wikipedia, CC BY-SA 4.0"
                      : "Wikidata"}
                  </ExternalSourceLink>
                </span>
              )}
            </div>
            <ScopeQuotes drone={d} />
            <RoleQuotes drone={d} />
            <FamilyBreadcrumb drone={d} catalog={drones} />
            <MergedEntries drone={d} />
          </div>
        </div>
        {deleting === d.id && <DeleteSystem drone={d} onCancel={() => setDeleting(undefined)} />}

        <DossierNav active={tab} />
        <div hidden={!overview} className="space-y-4">
          {overview && <CapabilitiesPanel drone={d} catalog={drones} />}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <Panel icon={FileText} title="Intelligence brief" right={<BriefDate drone={d} />}>
                <DossierSummary drone={d} svc={svc} />
              </Panel>
              {overview && <EventsPanel events={d.reportedEvents} preview />}
            </div>
            {overview && (
              <div className="min-w-0 space-y-4">
                <WhoSaysSo drone={d} />
                <StrongestLinks droneId={d.id} edges={relatedIntel?.edges ?? []} />
              </div>
            )}
          </div>
        </div>
        {tab === "specifications" && (
          <>
            <Panel id="specs" icon={ListFilter} title="Consensus specifications">
              <SpecTable drone={d} catalog={drones} />
              <AddSpecForm droneId={d.id} droneName={names.of(d)} specs={d.specs} />
            </Panel>
            <div className="grid items-start gap-4 lg:grid-cols-3">
              <PayloadsPanel drone={d} payloadFacts={payloadSpecs(d)} />
              <SensorsPanel drone={d} sensorFacts={sensorSpecs(d)} />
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
            <RelatedPanel droneId={d.id} edges={relatedIntel?.edges ?? []} />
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
            <PictureTimeline drone={d} />
          </>
        )}
        <div className="h-14 sm:hidden" />
        <MobileDock drone={d} counterpart={counterpart} />
      </div>
    </DossierImages>
  );
}

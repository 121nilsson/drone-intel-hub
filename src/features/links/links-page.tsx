import { useMemo } from "react";
import { startingPoints } from "@/entities/link-graph/search";
import { nodeFor, type LinkGraph } from "@/entities/link-graph/types";
import { useDrones } from "@/shared/infra/use-services";
import { Btn, EmptyState, Eyebrow, Loading, PageTitle, Segmented } from "@/shared/ui/primitives";
import { Compare } from "./compare";
import { Explore } from "./explore";
import { LinkFilters } from "./link-filters";
import { nodeText, plural } from "./link-text";
import {
  withFocus,
  withPair,
  withTab,
  type LinksSearch,
  type LinksTab,
  type SetLinksUrl,
} from "./links-state";
import { NodeMark } from "./node-look";
import { NodeSearch } from "./node-search";
import { useFocusAfter } from "./use-focus-after";
import { useLinkGraph } from "./use-link-graph";
import { WorthALook } from "./worth-a-look";

const TABS: readonly { value: LinksTab; label: string }[] = [
  { value: "explore", label: "Explore" },
  { value: "compare", label: "Compare" },
  { value: "findings", label: "Worth a look" },
];

export function LinksPage({ url, setUrl }: { url: LinksSearch; setUrl: SetLinksUrl }) {
  const graph = useLinkGraph();
  const drones = useDrones();
  const tab = url.tab ?? "explore";
  const focus = graph && url.focus ? nodeFor(graph, url.focus) : undefined;
  // What was pressed is gone in another tab, and round another object.
  const { ref, ask } = useFocusAfter<HTMLDivElement>(`${tab} ${focus?.id}`);
  const go = (id: string) => {
    if (tab !== "explore" || id !== focus?.id) ask();
    else ref.current?.focus({ preventScroll: true });
    setUrl(withFocus(url, id), { push: true });
  };
  const compare = (a: string, b: string | undefined) => {
    ask();
    setUrl(withPair(url, a, b), { push: true });
  };
  if (!graph) return <Loading label="Loading links…" />;
  return (
    <div className="space-y-4">
      <PageTitle subtitle="How systems, parts, organisations and deals connect, and the reports behind each link.">
        Links
      </PageTitle>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="What to look at"
          value={tab}
          options={TABS}
          onChange={(t) => setUrl(withTab(url, t), { push: true })}
        />
        {tab === "explore" && (
          <NodeSearch graph={graph} label="Find an object" onPick={go} className="sm:w-96" />
        )}
        {tab === "compare" && [url.a, url.b].every((id) => id && nodeFor(graph, id)) && (
          <div className="flex flex-wrap items-center gap-2">
            <LinkFilters url={url} setUrl={setUrl} />
          </div>
        )}
      </div>
      {tab === "findings" ? (
        <WorthALook graph={graph} onExplore={go} onCompare={compare} />
      ) : tab === "compare" ? (
        <div ref={ref} tabIndex={-1} role="group" aria-label="Comparison" className="outline-none">
          <Compare graph={graph} url={url} setUrl={setUrl} onExplore={go} />
        </div>
      ) : focus ? (
        // Another object is another look: what was chosen, opened up or moved belongs to the old one.
        <div
          ref={ref}
          tabIndex={-1}
          role="group"
          aria-label={`Links of ${focus.label}`}
          className="outline-none"
        >
          <Explore
            key={url.focus}
            graph={graph}
            drones={drones}
            focus={focus}
            url={url}
            setUrl={setUrl}
            onFocus={go}
            onCompare={compare}
          />
        </div>
      ) : (
        <>
          {url.focus && (
            <EmptyState>
              Nothing in the catalogue has this address. Search for it by name, or start from one of
              these.
            </EmptyState>
          )}
          <Start graph={graph} onPick={go} />
          {graph.unnamedDealSystems + graph.notDeals > 0 && (
            <p className="text-xs text-muted-foreground">
              Left out: {plural(graph.unnamedDealSystems, "link")} from a deal to a system that its
              quote is not about, and {plural(graph.notDeals, "sum")} on the Procurement page that{" "}
              {graph.notDeals === 1 ? "is" : "are"} no deal, such as a unit price.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Start({ graph, onPick }: { graph: LinkGraph; onPick: (id: string) => void }) {
  const points = useMemo(() => startingPoints(graph), [graph]);
  const sections = [
    { title: "Shared part names", nodes: points.filter((n) => n.type === "family") },
    { title: "Best connected organisations", nodes: points.filter((n) => n.type !== "family") },
  ].filter((s) => s.nodes.length);
  if (!sections.length) return <EmptyState>The catalogue has no recorded links yet.</EmptyState>;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {sections.map((s) => (
        <section key={s.title} className="min-w-0 space-y-2">
          <Eyebrow as="h2">{s.title}</Eyebrow>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {s.nodes.map((n) => (
              <li key={n.id}>
                <Btn
                  variant="quiet"
                  onClick={() => onPick(n.id)}
                  className="h-auto w-full justify-start gap-2.5 rounded-none px-3 py-2 text-sm whitespace-normal text-foreground"
                >
                  <NodeMark type={n.type} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="block font-medium">{n.label}</span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {n.type === "family"
                        ? nodeText(graph, n)
                        : plural(graph.at.get(n.id)?.length ?? 0, "link")}
                    </span>
                  </span>
                </Btn>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

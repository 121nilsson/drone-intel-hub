import { useEffect, useMemo, useRef } from "react";
import { startingPoints } from "@/entities/link-graph/search";
import { nodeFor, type LinkGraph } from "@/entities/link-graph/types";
import { useDrones } from "@/shared/infra/use-services";
import { Btn, EmptyState, Eyebrow, Loading, PageTitle } from "@/shared/ui/primitives";
import { Explore } from "./explore";
import { nodeText, plural } from "./link-text";
import { withFocus, type LinksSearch } from "./links-state";
import { NodeMark } from "./node-look";
import { NodeSearch } from "./node-search";
import { useLinkGraph } from "./use-link-graph";

/** Writes the page's state to the address. `push` makes it a step the reader can go back from. */
export type SetLinksUrl = (next: LinksSearch, opts?: { push?: boolean }) => void;

export function LinksPage({ url, setUrl }: { url: LinksSearch; setUrl: SetLinksUrl }) {
  const graph = useLinkGraph();
  const drones = useDrones();
  const focus = graph && url.focus ? nodeFor(graph, url.focus) : undefined;
  const go = (id: string) => {
    picked.current = true;
    setUrl(withFocus(url, id), { push: true });
  };
  const looked = useRef<HTMLDivElement>(null);
  const picked = useRef(false);
  const at = focus?.id;
  // What was pressed to get here is gone with the old object, and the keyboard's focus with it.
  useEffect(() => {
    if (picked.current) looked.current?.focus({ preventScroll: true });
    picked.current = false;
  }, [at]);
  if (!graph) return <Loading label="Loading links…" />;
  return (
    <div className="mx-auto max-w-[96rem] space-y-4 px-4 py-6">
      <PageTitle
        subtitle="How systems, parts, organisations and deals connect, and the reports behind each link."
        aside={<NodeSearch graph={graph} onPick={go} />}
      >
        Links
      </PageTitle>
      {focus ? (
        // Another object is another look: what was chosen, opened up or moved belongs to the old one.
        <div
          ref={looked}
          tabIndex={-1}
          role="group"
          aria-label={`Links of ${focus.label}`}
          className="outline-none"
        >
          <Explore
            key={focus.id}
            graph={graph}
            drones={drones}
            focus={focus}
            url={url}
            setUrl={setUrl}
            onFocus={go}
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
        </>
      )}
      {graph.unnamedDealSystems > 0 && (
        <p className="text-xs text-muted-foreground">
          {plural(graph.unnamedDealSystems, "link")} from a deal to a system its quote does not name{" "}
          {graph.unnamedDealSystems === 1 ? "is" : "are"} left out.
        </p>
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

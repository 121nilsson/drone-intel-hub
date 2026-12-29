import { Network } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { systemNodeId } from "@/entities/link-graph/address";
import {
  EDGE_TYPE_LABELS,
  RelatedRail,
  strongestLinks,
  type GraphEdge,
  type SystemLink,
} from "@/shared/ui/intel-graph";
import { ExploreLink } from "@/shared/ui/links";
import { Btn, Eyebrow, Panel } from "@/shared/ui/primitives";
import { Select } from "@/shared/ui/fields";
import { SectionLink } from "./dossier-navigation";

const STRONGEST = 10;

/** The ten strongest links, grouped, with how many there are in all. Every link is under Intelligence. */
export function StrongestLinks({ droneId, edges }: { droneId: string; edges: GraphEdge[] }) {
  const { groups, shown, systems, weak } = useMemo(() => strongestLinks(edges, STRONGEST), [edges]);
  const n = (count: number) => count.toLocaleString("en-US");
  return (
    <Panel
      id="related-preview"
      icon={Network}
      title="Related intelligence"
      right={systems > 0 && <SectionLink id="related">View all</SectionLink>}
    >
      <p className="text-sm text-muted-foreground">
        {!systems
          ? "No related system found."
          : shown
            ? `The ${shown === 1 ? "strongest" : `${shown} strongest`} of ${n(systems)} linked systems.`
            : `No strong link among ${n(systems)} linked systems.`}{" "}
        <ExploreLink focus={systemNodeId(droneId)}>Explore links</ExploreLink>
      </p>
      {groups.map((g) => (
        <section key={g.id} className="mt-3">
          <Eyebrow as="h3">{g.label}</Eyebrow>
          <ul className="divide-y divide-border">
            {g.links.map((link) => (
              <LinkRow key={link.id} link={link} />
            ))}
          </ul>
        </section>
      ))}
      {weak > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          {n(weak)} {weak === 1 ? "shares" : "share"} only a radio band, an operator or a reference
          page with it, which says little.
        </p>
      )}
    </Panel>
  );
}

function LinkRow({ link: { label, edge } }: { link: SystemLink }) {
  return (
    <li>
      <Link
        to={edge.deepLink.route}
        search={edge.deepLink.search ?? {}}
        hash={edge.deepLink.hash?.replace(/^#+/, "") ?? ""}
        title={edge.evidence.join(" · ")}
        className="block py-1.5 text-sm hover:text-primary [overflow-wrap:anywhere]"
      >
        {label}
        <span className="block text-xs text-muted-foreground">
          {edge.type === "counterpart" ? EDGE_TYPE_LABELS.counterpart : edge.evidence[0]}
        </span>
      </Link>
    </li>
  );
}

export function RelatedPanel({ droneId, edges }: { droneId: string; edges: GraphEdge[] }) {
  const [type, setType] = useState("");
  const [limit, setLimit] = useState(20);
  const filtered = type ? edges.filter((edge) => edge.type === type) : edges;
  return (
    <Panel
      id="related"
      icon={Network}
      title="Related intelligence"
      right={
        <Select
          aria-label="Filter related intelligence"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setLimit(20);
          }}
          size="sm"
        >
          <option value="">All types ({edges.length})</option>
          {Array.from(new Set(edges.map((edge) => edge.type))).map((t) => (
            <option key={t} value={t}>
              {EDGE_TYPE_LABELS[t]}
            </option>
          ))}
        </Select>
      }
    >
      <p className="mb-3 text-xs text-muted-foreground">
        Recorded relations, shared traits and calculated overlaps.{" "}
        <ExploreLink focus={systemNodeId(droneId)}>Explore only what is recorded</ExploreLink>
      </p>
      <RelatedRail edges={filtered} maxItems={limit} title="Connections" />
      {limit < filtered.length && (
        <Btn size="sm" variant="ghost" onClick={() => setLimit((n) => n + 20)}>
          Show more ({filtered.length - limit} remaining)
        </Btn>
      )}
    </Panel>
  );
}

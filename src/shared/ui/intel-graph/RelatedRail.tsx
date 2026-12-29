import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  BookOpen,
  Crosshair,
  GitBranch,
  Medal,
  Newspaper,
  Radio,
  Shield,
  Swords,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Btn, Eyebrow, Tag } from "@/shared/ui/primitives";
import {
  EDGE_TYPE_LABELS,
  edgeFigure,
  type GraphEdge,
  type GraphEdgeType,
} from "./intel-graph.contracts";

type Tone = "primary" | "accent" | "danger" | "default";

const LOOK: Record<GraphEdgeType, { icon: LucideIcon; tone: Tone }> = {
  counterpart: { icon: Swords, tone: "primary" },
  "rf-overlap": { icon: Radio, tone: "accent" },
  "ew-interaction": { icon: Shield, tone: "danger" },
  "kinetic-envelope": { icon: Crosshair, tone: "danger" },
  "spec-dispute": { icon: AlertTriangle, tone: "danger" },
  "shared-component": { icon: Wrench, tone: "default" },
  "shared-operator": { icon: Medal, tone: "accent" },
  "event-correlation": { icon: Newspaper, tone: "default" },
  lineage: { icon: GitBranch, tone: "primary" },
  "reference-shared": { icon: BookOpen, tone: "default" },
};

/** Related entries as a list, each with how it is related and what says so. */
export function RelatedRail({
  edges,
  title,
  maxItems = 8,
}: {
  edges: readonly GraphEdge[];
  /** Unset where what stands above it says what it is. */
  title?: string;
  maxItems?: number;
}) {
  if (!edges.length) return <p className="text-sm text-muted-foreground">Nothing related found.</p>;
  return (
    <div className="space-y-2">
      {title && (
        <Eyebrow as="h4">
          {title} ({edges.length > maxItems ? `${maxItems} of ${edges.length}` : edges.length})
        </Eyebrow>
      )}
      <ul className="-mx-2">
        {edges.slice(0, maxItems).map((edge) => (
          <Row key={`${edge.type}:${edge.targetId}`} edge={edge} />
        ))}
      </ul>
    </div>
  );
}

/** Other posts about what a post reports, under it in the feed, closed until asked for. */
export function RelatedDisclosure({ edges }: { edges: readonly GraphEdge[] }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  if (!edges.length) return null;
  return (
    <DisclosureRow
      as="div"
      size="sm"
      title="Posts about the same event"
      count={edges.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <ul className="-mx-2">
        {(all ? edges : edges.slice(0, 2)).map((edge) => (
          <Row key={edge.targetId} edge={edge} bare />
        ))}
      </ul>
      {!all && edges.length > 2 && (
        <Btn variant="link" className="text-xs" onClick={() => setAll(true)}>
          Show {edges.length - 2} more
        </Btn>
      )}
    </DisclosureRow>
  );
}

function Row({
  edge,
  bare = false,
}: {
  edge: GraphEdge;
  /** Only its name: what stands above says how they are all related. */
  bare?: boolean;
}) {
  const { icon: Icon, tone } = LOOK[edge.type];
  const { route, search = {}, hash = "" } = edge.deepLink;
  return (
    <li>
      <Link
        to={route}
        search={search}
        hash={hash.replace(/^#+/, "")}
        className="flex items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-secondary"
      >
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{edge.targetLabel}</span>
            {!bare && (
              <Tag tone={tone} className="shrink-0">
                {EDGE_TYPE_LABELS[edge.type]}
              </Tag>
            )}
            {edgeFigure(edge) && (
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {edgeFigure(edge)}
              </span>
            )}
          </span>
          {/* That a counterpart is recorded as one is what its tag says. */}
          {!bare && edge.type !== "counterpart" && (
            <span className="line-clamp-1 text-xs text-muted-foreground">
              {edge.evidence.join(" · ")}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

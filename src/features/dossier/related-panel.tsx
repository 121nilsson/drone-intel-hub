import { Network } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { EDGE_TYPE_LABELS, RelatedRail, type GraphEdge } from "@/shared/ui/intel-graph";
import { Btn, Panel, Tag } from "@/shared/ui/primitives";
import { Select } from "@/shared/ui/fields";
import { SectionLink } from "./dossier-navigation";

export function RelatedPanel({
  edges,
  preview = false,
}: {
  edges: GraphEdge[];
  preview?: boolean;
}) {
  const [type, setType] = useState("");
  const [limit, setLimit] = useState(20);
  if (preview && !edges.length) return null;
  const filtered = type ? edges.filter((edge) => edge.type === type) : edges;
  return (
    <Panel
      id={preview ? "related-preview" : "related"}
      icon={Network}
      title="Related intelligence"
      right={
        preview ? (
          <SectionLink id="related">View all ({edges.length})</SectionLink>
        ) : (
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
        )
      }
    >
      {preview ? (
        <ul className="divide-y divide-border">
          {edges.slice(0, 3).map((edge, i) => (
            <li key={i}>
              <Link
                to={edge.deepLink.route}
                search={edge.deepLink.search ?? {}}
                hash={edge.deepLink.hash?.replace(/^#+/, "") ?? ""}
                title={edge.evidence.join(" · ")}
                className="flex flex-wrap items-center justify-between gap-1 py-1.5 text-sm hover:text-primary"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">{edge.targetLabel}</span>
                <Tag tone="accent">{EDGE_TYPE_LABELS[edge.type]}</Tag>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <RelatedRail edges={filtered} maxItems={limit} title="Connections" />
          {limit < filtered.length && (
            <Btn size="sm" variant="ghost" onClick={() => setLimit((n) => n + 20)}>
              Show more ({filtered.length - limit} remaining)
            </Btn>
          )}
        </>
      )}
    </Panel>
  );
}

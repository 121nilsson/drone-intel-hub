import { useMemo, useState } from "react";
import { findNodes } from "@/entities/link-graph/search";
import type { LinkGraph } from "@/entities/link-graph/types";
import { cn } from "@/lib/utils";
import { SearchInput } from "@/shared/ui/fields";
import { Btn } from "@/shared/ui/primitives";
import { nodeText, plural } from "./link-text";
import { NodeMark } from "./node-look";

/** Finds an object of the graph by any of its names. It does not search the posts. */
export function NodeSearch({
  graph,
  label,
  placeholder = "Find a system, part or organisation…",
  onPick,
  className,
}: {
  graph: LinkGraph;
  label: string;
  placeholder?: string;
  onPick: (id: string) => void;
  className?: string;
}) {
  const [typed, setTyped] = useState("");
  const found = useMemo(() => findNodes(graph, typed), [graph, typed]);
  return (
    <div
      className={cn("relative w-full", className)}
      onKeyDown={(e) => {
        if (e.key === "Escape") setTyped("");
      }}
    >
      <SearchInput label={label} value={typed} onChange={setTyped} placeholder={placeholder} />
      {typed.trim() && (
        <ul
          aria-label="Matches"
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-96 divide-y divide-border overflow-y-auto rounded-md border border-border bg-popover shadow-md"
        >
          {found.map((n) => (
            <li key={n.id}>
              <Btn
                variant="quiet"
                className="h-auto w-full justify-start gap-2.5 py-1.5 text-left whitespace-normal"
                onClick={() => {
                  setTyped("");
                  onPick(n.id);
                }}
              >
                <NodeMark type={n.type} />
                <span className="min-w-0">
                  <span className="block font-medium text-foreground">{n.label}</span>
                  <span className="block text-xs font-normal">
                    {nodeText(graph, n)} · {plural(graph.at.get(n.id)?.length ?? 0, "link")}
                  </span>
                </span>
              </Btn>
            </li>
          ))}
          {!found.length && (
            <li className="px-3 py-2 text-sm text-muted-foreground">Nothing by that name.</li>
          )}
        </ul>
      )}
    </div>
  );
}

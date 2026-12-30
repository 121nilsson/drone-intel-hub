import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { MATCHES, findNodes } from "@/entities/link-graph/search";
import type { LinkGraph } from "@/entities/link-graph/types";
import { cn } from "@/lib/utils";
import { SearchInput } from "@/shared/ui/fields";
import { Btn } from "@/shared/ui/primitives";
import { nodeText, plural } from "./link-text";
import { NodeMark } from "./node-look";

/**
 * Finds an object of the graph by any of its names. It does not search the posts. The matches lie over
 * the drawing, so they go when the reader turns to something else, and come back with the field.
 */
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
  const [left, setLeft] = useState(false);
  const found = useMemo(() => findNodes(graph, typed), [graph, typed]);
  const box = useRef<HTMLDivElement>(null);
  const shown = !!typed.trim() && !left;

  useEffect(() => {
    if (!shown) return;
    // Not by the focus alone: a press on the drawing need not move it.
    const press = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setLeft(true);
    };
    document.addEventListener("pointerdown", press);
    return () => document.removeEventListener("pointerdown", press);
  }, [shown]);

  /** Down from the field into the matches, and up from the first of them back to it. */
  const step = (e: KeyboardEvent<HTMLDivElement>) => {
    const field = e.currentTarget.querySelector("input");
    if (e.key === "Escape") {
      setTyped("");
      field?.focus();
      return;
    }
    const down = e.key === "ArrowDown";
    if (!down && e.key !== "ArrowUp") return;
    if (down && left && typed.trim()) {
      e.preventDefault();
      setLeft(false);
      return;
    }
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("ul button")];
    const at = rows.indexOf(e.target as HTMLElement);
    if (!rows.length || (at < 0 && !down)) return;
    e.preventDefault();
    (down ? rows[Math.min(at + 1, rows.length - 1)] : (rows[at - 1] ?? field))?.focus();
  };

  return (
    <div
      ref={box}
      className={cn("relative w-full", className)}
      onKeyDown={step}
      onFocus={() => setLeft(false)}
      // A field that kept the focus gets none when it is pressed again.
      onPointerDown={() => setLeft(false)}
      onBlur={({ currentTarget: own, relatedTarget: to }) => {
        // A press on the list's scrollbar, or in Safari on a match, focuses what lies around the
        // field, if anything: that is no turn to something else.
        if (to && !own.contains(to) && !to.contains(own)) setLeft(true);
      }}
    >
      <SearchInput
        label={label}
        value={typed}
        onChange={(value) => {
          setTyped(value);
          setLeft(false);
        }}
        placeholder={placeholder}
      />
      <p role="status" className="sr-only">
        {shown &&
          found.length > 0 &&
          (found.length < MATCHES
            ? plural(found.length, "match", "matches")
            : `The ${MATCHES} best matches`)}
        {shown && !found.length && "Nothing by that name."}
      </p>
      {shown && (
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
            <li aria-hidden className="px-3 py-2 text-sm text-muted-foreground">
              Nothing by that name.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

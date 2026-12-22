import type { ReactNode } from "react";
import { INCIDENT_KINDS } from "@/entities/incident/types";
import { EVENT_KIND_LABEL } from "@/shared/ui/event-labels";
import { KindSymbol } from "./kind-symbol";
import { isArea, type MapMark } from "./marks";

/** What the marks mean, only for what the map shows now. The disputed area is always explained. */
export function MapLegend({ marks }: { marks: readonly MapMark[] }) {
  const has = (test: (m: MapMark) => boolean) => marks.some(test);
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
      {INCIDENT_KINDS.filter((k) => has((m) => m.kind === k)).map((k) => (
        <Item key={k} symbol={<KindSymbol kind={k} />}>
          {EVENT_KIND_LABEL[k]}
        </Item>
      ))}
      {has((m) => m.kind === "mixed") && (
        <Item symbol={<KindSymbol kind="mixed" />}>Several kinds</Item>
      )}
      {has((m) => m.form === "near") && (
        <Item
          symbol={
            <span className="grid size-3.5 place-items-center rounded-full bg-muted-foreground/30">
              <span className="size-1.5 rounded-full bg-muted-foreground" />
            </span>
          }
        >
          Near the place
        </Item>
      )}
      {has(isArea) && (
        <Item
          symbol={
            <span className="block h-3 w-4 rounded-[2px] border border-muted-foreground bg-muted-foreground/20" />
          }
        >
          Only the area is stated
        </Item>
      )}
      <Item
        symbol={
          <span className="block h-3 w-4 rounded-[2px] border border-input bg-[repeating-linear-gradient(-45deg,var(--muted-foreground)_0_1.5px,transparent_1.5px_4px)]" />
        }
      >
        Disputed or occupied: Crimea
      </Item>
    </ul>
  );
}

function Item({ symbol, children }: { symbol: ReactNode; children: ReactNode }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      <span aria-hidden className="inline-flex">
        {symbol}
      </span>
      {children}
    </li>
  );
}

import { useState } from "react";
import type { Column } from "@/shared/ui/data-table";
import { Num } from "@/shared/ui/primitives";
import { count, num } from "@/shared/ui/radar-words";
import type { OpenRow } from "./row-details";

/** How the lists of the Radar page hold, group and count their rows. */

export function useOpenRow(list: string): OpenRow {
  const [id, setId] = useState<string>();
  return { list, id, toggle: (next) => setId((held) => (held === next ? undefined : next)) };
}

export const number = <T,>(id: string, header: string, value: (row: T) => number): Column<T> => ({
  id,
  header,
  align: "right",
  cell: (row) => <Num>{num(value(row))}</Num>,
});

/** The count a list is about: beside the name on a card, "13 outlets". */
export const outlets = <T,>(header: string, value: (row: T) => number): Column<T> => ({
  ...number("sources", header, value),
  inCard: "aside",
  cardCell: (row) => (
    <span className="text-muted-foreground">
      <Num>{count(value(row), "outlet")}</Num>
    </span>
  ),
});

/** The rows in labelled groups, without the empty ones. */
export const grouped = <T, K extends string>(
  rows: readonly T[],
  order: readonly K[],
  of: (row: T) => K,
  label: (key: K, rows: readonly T[]) => string,
) =>
  order.flatMap((id) => {
    const mine = rows.filter((r) => of(r) === id);
    return mine.length ? [{ id, label: label(id, mine), rows: mine }] : [];
  });

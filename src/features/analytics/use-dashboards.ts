import type { Query } from "@/entities/analytics/charts";
import { useEffect, useState } from "react";
import { z } from "zod";
import { periods } from "./ranges";
const key = "dti.analytics.boards.v1";
const widget = z.object({
  id: z.number().int().min(0).max(80),
  filter: z.string().max(120),
  metric: z.string().max(32),
  period: z.string().refine((v) => v === "Global" || periods.slice(0, -1).includes(v)),
  wide: z.boolean(),
});
const schema = z
  .array(z.object({ name: z.string().min(1).max(42), items: z.array(widget).max(32) }))
  .min(1)
  .max(20);
export type Widget = z.infer<typeof widget>;
export function useDashboards() {
  const [boards, set] = useState<z.infer<typeof schema>>([{ name: "My dashboard", items: [] }]);
  const [warning, warn] = useState(""),
    [index, choose] = useState(0);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) set(schema.parse(JSON.parse(raw)));
    } catch {
      warn("Could not read local dashboards.");
    }
  }, []);
  function save(next: typeof boards) {
    if (!schema.safeParse(next).success) {
      warn("Maximum 20 dashboards with 32 panels each.");
      return;
    }
    set(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      warn("");
    } catch {
      warn("Dashboard changes are only in memory. Browser storage failed.");
    }
  }
  const board = boards[index] ?? boards[0]!,
    items = board.items;
  function update(items: Widget[]) {
    save(boards.map((b) => (b === board ? { ...b, items } : b)));
  }
  function find(id: number) {
    return items.some((w) => w.id === id);
  }
  function pin(id: number, q: Query) {
    update(
      find(id)
        ? items.filter((w) => w.id !== id)
        : [...items, { id, filter: q.filter, metric: q.metric, wide: false, period: "Global" }],
    );
  }
  function add() {
    const name = window.prompt("Dashboard name")?.trim();
    if (!name || name.length > 42 || boards.some((b) => b.name === name) || boards.length >= 20)
      return;
    save([...boards, { name, items: [] }]);
    choose(boards.length);
  }
  return { board, boards, index, choose, add, update, pin, find, warning };
}

import { isActivitySpec } from "@/entities/drone/activity";
import { claimCounts, claimGrade } from "@/entities/drone/claim-review";
import type { Drone } from "@/entities/drone/types";
import { isIncidentKind } from "@/entities/incident/types";
import { isWeight } from "@/entities/procurement/display";
import type { Procurement } from "@/entities/procurement/types";
import { isFinancialSpec } from "@/entities/procurement/routing";
import type { Gave } from "./filters";

/** What each post gave the catalogue, read from what is stored now. Pure. */
export interface PostResult {
  /** Figures of it that count today; one the checks rejected is not among them. */
  figures: number;
  /** Those of them nothing has confirmed. */
  unconfirmed: number;
  /** Reported events of the kinds the Events page does not list: a test, a delivery, a fair. */
  otherEvents: number;
  contracts: number;
}

const NONE: PostResult = { figures: 0, unconfirmed: 0, otherEvents: 0, contracts: 0 };

export function resultsByPost(
  drones: readonly Drone[],
  procurements: readonly Procurement[],
): ReadonlyMap<string, PostResult> {
  const out = new Map<string, PostResult>();
  const of = (postId: string) => {
    let r = out.get(postId);
    if (!r) out.set(postId, (r = { ...NONE }));
    return r;
  };
  for (const d of drones) {
    for (const spec of d.specs) {
      // A count of launches or a price is not a figure of the system.
      if (isActivitySpec(spec) || isFinancialSpec(spec)) continue;
      for (const c of spec.claims) {
        if (!c.sourceId || !claimCounts(c) || !/\d/.test(String(c.value))) continue;
        const r = of(c.sourceId);
        r.figures++;
        if (claimGrade(c) !== "confirmed") r.unconfirmed++;
      }
    }
    for (const e of d.reportedEvents ?? [])
      if (!isIncidentKind(e.kind))
        for (const id of new Set(e.sources.map((s) => s.sourceId))) if (id) of(id).otherEvents++;
  }
  for (const p of procurements) if (p.sourceId && !isWeight(p)) of(p.sourceId).contracts++;
  return out;
}

export interface PostGave extends PostResult {
  /** Events in all; undefined while the incidents are not known, never zero for that reason. */
  events: number | undefined;
  systems: number;
}

export const postGave = (
  result: PostResult | undefined,
  incidents: number | undefined,
  systems: number,
): PostGave => ({
  ...(result ?? NONE),
  events: incidents === undefined ? undefined : incidents + (result?.otherEvents ?? 0),
  systems,
});

/** Whether a post belongs under a "gave" filter. One whose events are not known gave no "nothing". */
export function matchesGave(g: PostGave, want: Gave): boolean {
  if (want === "figure") return g.figures > 0;
  if (want === "event") return (g.events ?? 0) > 0;
  return !g.figures && g.events === 0 && !g.contracts && !g.systems;
}

const n = (count: number, one: string) =>
  count ? [`${count} ${one}${count === 1 ? "" : "s"}`] : [];

/** "2 figures (1 unconfirmed) · 1 event · 1 system"; what is not known is said, not left out. */
export function resultLine(g: PostGave): string {
  const figures = n(g.figures, "figure").map((s) =>
    !g.unconfirmed
      ? s
      : `${s} (${g.unconfirmed === g.figures ? "unconfirmed" : `${g.unconfirmed} unconfirmed`})`,
  );
  const parts = [
    ...figures,
    ...n(g.events ?? 0, "event"),
    ...n(g.contracts, "contract"),
    ...n(g.systems, "system"),
  ];
  if (g.events === undefined) return [...parts, "events not known"].join(" · ");
  return parts.length ? parts.join(" · ") : "No figure, event or system";
}

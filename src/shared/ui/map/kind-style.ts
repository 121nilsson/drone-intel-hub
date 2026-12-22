import type { IncidentKind } from "@/entities/incident/types";

/** A kind has a colour and a shape of its own, so it reads without telling the colours apart. */

export const KIND_COLOUR: Record<IncidentKind | "mixed", string> = {
  strike: "text-destructive",
  shootdown: "text-info",
  sighting: "text-warning",
  capture: "text-chart-5",
  mixed: "text-foreground",
};

const n = (v: number) => String(Math.round(v * 100) / 100);

/** Paths around the origin with about the same area for the same `r`. */
export const KIND_SHAPE: Record<IncidentKind, (r: number) => string> = {
  // Round: a hit.
  strike: (r) => `M${n(-r)} 0A${n(r)} ${n(r)} 0 1 0 ${n(r)} 0A${n(r)} ${n(r)} 0 1 0 ${n(-r)} 0Z`,
  // Pointing down: brought down.
  shootdown: (r) =>
    `M${n(-r * 1.15)} ${n(-r * 0.85)}L${n(r * 1.15)} ${n(-r * 0.85)}L0 ${n(r * 1.15)}Z`,
  sighting: (r) => `M0 ${n(-r * 1.25)}L${n(r * 1.25)} 0L0 ${n(r * 1.25)}L${n(-r * 1.25)} 0Z`,
  capture: (r) => {
    const s = n(r * 0.9);
    return `M-${s} -${s}H${s}V${s}H-${s}Z`;
  },
};

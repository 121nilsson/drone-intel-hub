import type { FleetRow, WeekPoint } from "@/entities/ops/ai-performance";

export type PerformanceDays = 7 | 14 | 30;
export interface TrafficRow {
  provider: string;
  model: string;
  day: string | null;
  purpose: string | null;
  sent: number;
  successes: number;
  timeouts: number;
  /** No answer at all: the connection was refused or broke. */
  transport: number;
  /** An error status from the provider. */
  http: number;
  /** An answer that was empty, cut off or not the JSON asked for. */
  unusable: number;
  incomplete: number;
  input: number;
  output: number;
  weightedInput: number;
  weightedOutput: number;
  p50: number | null;
  p95: number | null;
}
export interface PerformanceHistory {
  traffic: TrafficRow[];
  week: WeekPoint[];
}
export interface PerformanceReport extends PerformanceHistory {
  days: PerformanceDays;
  asOf: number;
  fleet: FleetRow[];
  available: boolean;
}

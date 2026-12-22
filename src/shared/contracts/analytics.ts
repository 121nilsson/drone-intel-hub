import type { Query, Report } from "@/entities/analytics/charts";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { AutonomyEventKind } from "./verification";
export type Observation = { at: number; metrics: Record<string, number> };
export interface EventRow {
  at: number;
  action: AutonomyEventKind;
  actor: string;
  undo: number | null;
  /** False when nobody can take it back: it says nothing about how long decisions stand. */
  reversible?: boolean;
  reason: string;
  counts: Record<string, number> | null;
  version: string | null;
}
export interface Send {
  at: number;
  provider: string;
  model: string;
  purpose: string;
  kind: string;
  outcome: string;
  duration: number;
  input: number | null;
  output: number | null;
  weighted: number | null;
  key: string | null;
  ordinal: number | null;
  band: string;
  funded: boolean;
}
export interface Job {
  at: number;
  task: string;
  duration: number | null;
  status: string;
  trigger: string;
}
export interface Probe {
  at: number;
  version: string;
  digest: string;
  family: string;
  result: string;
  score: number | null;
}
export interface Fetch {
  at: number;
  id: string;
  ok: boolean;
  fetched: number;
  relevant: number;
}
export interface AnalyticsRepo {
  posts(q: Query): Promise<RawDispatch[]>;
  sends(q: Query): Promise<Send[]>;
  ledger(q: Query): Promise<EventRow[]>;
  jobs(q: Query): Promise<Job[]>;
  fetches(q: Query): Promise<Fetch[]>;
  probes(q: Query): Promise<Probe[]>;
  media(q: Query): Promise<{ at: number; read: number | null; bytes: number }[]>;
  backups(q: Query): Promise<{ at: number; status: string; bytes: number | null }[]>;
  samples(q: Query): Promise<Observation[]>;
  sizes(): Promise<Record<string, number>>;
  save(
    at: number,
    metrics: Record<string, number>,
    grades: Record<string, string>,
  ): Promise<boolean>;
}
export type Analytics = (query: Query) => Promise<Report>;
export const rowLimit = 50000;

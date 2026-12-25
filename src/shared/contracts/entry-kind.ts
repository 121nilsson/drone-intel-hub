import type { KindStanding } from "@/entities/drone/entry-kind";
import type { EntryKind } from "@/entities/drone/types";

/** The state of the two readers that say what an entry is, for the Operations page. */
export interface EntryKindStatus {
  /** `provider:model` of both; empty when two of different families are not configured. */
  readers: string[];
  /** Per reader, how it did on the names whose kind is known, per answer. */
  standing: Record<string, Record<EntryKind, KindStanding>>;
  bar: { controls: number; budget: number; windowDays: number };
  /** Decisions of this loop in the ledger, and how many of them were taken back. */
  scoped: { made: number; takenBack: number };
  retired: { made: number; takenBack: number };
  /** Entries without a scope that the readers may look at, and those they have looked at. */
  open: number;
  read: number;
  lastRun?: { at: string; reason: string };
}

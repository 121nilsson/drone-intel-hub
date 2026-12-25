import { createServerFn } from "@tanstack/react-start";
import type { GapYieldRow, GapYieldSummary } from "@/entities/drone/collection-gaps";

export interface GapCollectionView {
  /** Whether the loop is on; off means nothing is searched or fetched. */
  enabled: boolean;
  /** The search provider the environment selected; `none` means the job skips. */
  provider: string;
  dailyBudget: number;
  usedToday: number;
  /** Searches a day old or more: how many of them filled what they looked for. */
  summary: GapYieldSummary;
  /** Why no more figures are searched for, while the brake holds. */
  brake?: string;
  /** Newest first. */
  rows: GapYieldRow[];
}

/** What the system searched for, what it kept, and whether the gap closed. Read-only. */
export const fetchGapCollection = createServerFn({ method: "GET" }).handler(
  async (): Promise<GapCollectionView> => {
    const { readGapView } = await import("@/shared/infra/sources/gap-collection.server");
    return readGapView();
  },
);

/** The owner's undo of one search, from its Ledger row. */
export const undoGapSearch = createServerFn({ method: "POST" })
  .validator((d: { targetId: string }) => {
    if (!d || typeof d.targetId !== "string" || !d.targetId || d.targetId.length > 300)
      throw new Error("targetId must name a search");
    return { targetId: d.targetId };
  })
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { undoGapSearch: undo } = await import("./gap-undo.server");
    return undo(data.targetId);
  });

import { createServerFn } from "@tanstack/react-start";
import type { FigureKindStatus } from "@/shared/contracts/figure-kind";

/** What the confirmed headline figures are said of, for the Autonomy page. Read-only. */
export const fetchFigureKinds = createServerFn({ method: "GET" }).handler(
  async (): Promise<FigureKindStatus> => {
    const { figureKindStatus } = await import("./figure-kind.server");
    return await figureKindStatus();
  },
);

const checkTarget = (d: unknown): { target: string } => {
  const target = (d as { target?: unknown } | null)?.target;
  if (typeof target !== "string" || !/^[^/]{1,200}\/[^/]{1,200}\/[^/]{1,100}$/.test(target))
    throw new Error("target must be one held value: entry/attribute/claim");
  return { target };
};

/** The owner's undo of one hold, from its Ledger row. */
export const releaseFigureKind = createServerFn({ method: "POST" })
  .validator(checkTarget)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { undoFigureKind } = await import("./figure-kind.server");
    return await undoFigureKind(data.target);
  });

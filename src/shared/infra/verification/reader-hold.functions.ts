import { createServerFn } from "@tanstack/react-start";
import type { ReaderHoldStatus } from "@/shared/contracts/reader-hold";

/** The second reader's hold on verified values, for the Autonomy page. Read-only. */
export const fetchReaderHold = createServerFn({ method: "GET" }).handler(
  async (): Promise<ReaderHoldStatus> => {
    const { readerHoldStatus } = await import("./reader-hold.server");
    return await readerHoldStatus();
  },
);

const checkTarget = (d: unknown): { target: string } => {
  const target = (d as { target?: unknown } | null)?.target;
  if (typeof target !== "string" || !/^[^/]{1,200}\/[^/]{1,200}\/[^/]{1,100}$/.test(target))
    throw new Error("target must be one held value: entry/attribute/claim");
  return { target };
};

/** The owner's undo of one hold, from its Ledger row. */
export const releaseReaderHold = createServerFn({ method: "POST" })
  .validator(checkTarget)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { undoReaderHold } = await import("./reader-hold.server");
    return await undoReaderHold(data.target);
  });

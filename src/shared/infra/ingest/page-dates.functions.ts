import { createServerFn } from "@tanstack/react-start";

/** The owner's undo of one run that dated stored web pages, from its Ledger row. */
export const undoDatedPages = createServerFn({ method: "POST" })
  .validator((d: { target: string }) => {
    if (!d || typeof d.target !== "string" || !/^pages:[\d:.TZ-]{20,30}$/.test(d.target))
      throw new Error("target must be a run that dated pages");
    return { target: d.target };
  })
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { undoPageDates } = await import("./page-dates.server");
    return await undoPageDates(data.target);
  });

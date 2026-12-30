import { createServerFn } from "@tanstack/react-start";

/** The owner's undo of one look at the archive, from its Ledger row: the posts get their text back. */
export const undoArchiveLook = createServerFn({ method: "POST" })
  .validator((d: { target: string }) => {
    if (!d || typeof d.target !== "string" || !/^archive:[\d:.TZ-]{20,30}$/.test(d.target))
      throw new Error("target must be a run of the archive look");
    return { target: d.target };
  })
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { restoreArchiveTexts } = await import("./archive-look.server");
    return await restoreArchiveTexts(data.target);
  });

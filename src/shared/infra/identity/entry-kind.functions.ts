import { createServerFn } from "@tanstack/react-start";
import type { EntryKindStatus } from "@/shared/contracts/entry-kind";

/** The state of the readers that say what an entry is, for the Operations page. Read-only. */
export const fetchEntryKind = createServerFn({ method: "GET" }).handler(
  async (): Promise<EntryKindStatus> => {
    const { entryKindStatus } = await import("./entry-kind.server");
    return await entryKindStatus();
  },
);

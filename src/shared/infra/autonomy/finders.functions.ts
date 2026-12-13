import { createServerFn } from "@tanstack/react-start";
import type { FinderReport } from "./finders";

/** The Autonomy page's "Who found the errors" panel. Read-only. */
export const fetchFinderReport = createServerFn({ method: "GET" }).handler(
  async (): Promise<FinderReport> => {
    const { readFinderReport } = await import("./finders.server");
    return await readFinderReport();
  },
);

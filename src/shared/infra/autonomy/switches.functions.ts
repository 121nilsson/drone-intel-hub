import { createServerFn } from "@tanstack/react-start";
import type { SwitchesReport } from "@/shared/contracts/switches-report";

/** The Operations page's switch list. Read-only: the owner changes a switch in the environment. */
export const fetchSwitches = createServerFn({ method: "GET" }).handler(
  async (): Promise<SwitchesReport> => {
    const { switchesReport } = await import("./switches-report.server");
    return switchesReport();
  },
);

import { createServerFn } from "@tanstack/react-start";
import type { SwitchesReport } from "@/shared/contracts/switches-report";

/** The Operations page's switch list. */
export const fetchSwitches = createServerFn({ method: "GET" }).handler(
  async (): Promise<SwitchesReport> => {
    const { switchesReport } = await import("./switches-report.server");
    return await switchesReport();
  },
);

/** Turns a loop that has a button on or off. The environment's "off" still wins. */
export const setSwitch = createServerFn({ method: "POST" })
  .validator((d: { name: string; on: boolean }) => {
    if (!d || typeof d.name !== "string" || typeof d.on !== "boolean")
      throw new Error("name and on are required");
    return { name: d.name, on: d.on };
  })
  .handler(async ({ data }): Promise<{ on: boolean }> => {
    const { setStoredSwitch } = await import("./stored-switches.server");
    const { on } = await setStoredSwitch(data.name, data.on);
    return { on };
  });

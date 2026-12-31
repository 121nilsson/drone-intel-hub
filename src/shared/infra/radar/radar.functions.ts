import { createServerFn } from "@tanstack/react-start";
import type { RadarAnswer } from "@/shared/contracts/radar";

/** The stored night. Reads only: opening the page never computes one. */
export const fetchRadar = createServerFn({ method: "GET" }).handler(
  async (): Promise<RadarAnswer> => {
    const { radarAnswer } = await import("@/shared/infra/radar/page.server");
    return await radarAnswer();
  },
);

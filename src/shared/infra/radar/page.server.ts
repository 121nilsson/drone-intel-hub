import { readRadarResult } from "@/entities/radar/stored-result";
import type { RadarAnswer } from "@/shared/contracts/radar";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";

/** Nights looked at for one this code can draw: after an update the newest may be of another shape. */
const NIGHTS_READ = 7;

/** The stored night for the page. It only reads: a storage failure is thrown and shown there. */
export async function radarAnswer(): Promise<RadarAnswer> {
  const { radar } = serverServices();
  if (!radar.available) return { status: "no_db" };
  const nights = await radar.nights(NIGHTS_READ);
  let latest: Extract<RadarAnswer, { status: "server" }>["latest"] = null;
  for (const n of nights) {
    const result = readRadarResult(n.result);
    if (!result) continue;
    latest = { night: n.night, computedAt: n.computedAt, result };
    break;
  }
  const newest = nights[0]?.night;
  return {
    status: "server",
    latest,
    ...(newest && newest !== latest?.night ? { unreadable: newest } : {}),
    scanning: autonomySwitchEnabled("radar_scan"),
    steers: {
      on: autonomySwitchEnabled("radar_steering"),
      search: autonomySwitchEnabled("gap_collection"),
      reader: autonomySwitchEnabled("ai_verifier") && autonomySwitchEnabled("reader_hold"),
    },
  };
}

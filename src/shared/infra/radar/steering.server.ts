import { readRadarResult } from "@/entities/radar/stored-result";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * What the radar's newest night says to the two loops it orders: which systems without a figure were
 * named by how many outlets (the gap search), and which claims stand behind a figure that changed or is
 * disputed (the second reader). An order and nothing else, so a loop goes on without it when there is
 * none.
 */
export interface RadarSteering {
  night: string;
  /** Separate outlets in the night's week, per entry the gap search has as a target. */
  attention: ReadonlyMap<string, number>;
  claims: ReadonlySet<string>;
}

/** A night older than this says nothing about the week's attention any more. */
const FRESH_MS = 2 * 86_400_000;

/** Undefined while the switch is off, and when the newest night is old, unreadable or not there. */
export async function radarSteering(now: number): Promise<RadarSteering | undefined> {
  if (!autonomySwitchEnabled("radar_steering")) return undefined;
  const { radar } = serverServices();
  if (!radar.available) return undefined;
  try {
    const [newest] = await radar.nights(1);
    if (!newest || !(now - Date.parse(newest.computedAt) <= FRESH_MS)) return undefined;
    const result = readRadarResult(newest.result);
    if (!result) return undefined;
    return {
      night: newest.night,
      attention: new Map(result.gaps.attention.map((a) => [a.id, a.sources])),
      claims: new Set(result.figures.rows.flatMap((r) => r.claims)),
    };
  } catch (e) {
    console.error(
      "[radar] the newest night could not be read; the queues keep their usual order",
      e,
    );
    return undefined;
  }
}

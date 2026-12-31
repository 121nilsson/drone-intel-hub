import { radarSteps, recordedSince, type RadarResult } from "@/entities/radar/result";
import type { Strip } from "@/entities/radar/strip";
import { documentsOf } from "@/shared/contracts/store";
import { inSteps } from "@/shared/infra/event-loop";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { GATE_VERSION } from "@/shared/infra/ingest/ingest-relevance";
import { serverServices } from "@/shared/infra/server-services.server";
import { figureSearches } from "@/shared/infra/sources/gap-collection.server";

/**
 * The night's result of the radar, read together from the recording, the catalogue, the Queue, the
 * sources and the gap search's memory, and stored. No model is asked, and nothing is written but the
 * result. A read that fails fails the night: half a result would look like a quiet week.
 */
export async function computeNight(
  now: string,
  began: string,
  waiting: Strip["waiting"],
): Promise<RadarResult> {
  const services = serverServices();
  const { radar } = services;
  const at = new Date(now);
  const since = recordedSince(at.getTime());
  const documents = await services.backend.documents();
  const [recorded, facts, queued, drones, sources, independence] = await Promise.all([
    radar.recorded(since),
    radar.facts(since),
    radar.queuedNames(),
    documents.load("drones"),
    documents.load("sources"),
    // Says for itself when it could not read who carries whose text; the page shows that.
    loadIndependence(documents, at),
  ]);
  const stored = documentsOf(drones) ?? [];
  const steps = radarSteps({
    now: at.getTime(),
    recorded,
    facts,
    stored,
    queued,
    sources: documentsOf(sources) ?? [],
    waiting,
    gate: GATE_VERSION,
    began,
    networks: independence.ctx.networks,
    searches: await figureSearches(stored, at),
  });
  const result = await inSteps(steps);
  await radar.saveNight({ night: now.slice(0, 10), computedAt: new Date().toISOString(), result });
  return result;
}

import { radarSteps, recordedSince, type RadarResult } from "@/entities/radar/result";
import type { Strip } from "@/entities/radar/strip";
import { documentsOf, type ServerDocumentStore } from "@/shared/contracts/store";
import { inSteps } from "@/shared/infra/event-loop";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { GATE_VERSION } from "@/shared/infra/ingest/ingest-relevance";
import { serverServices } from "@/shared/infra/server-services.server";
import { figureSearches } from "@/shared/infra/sources/gap-collection.server";
import { again } from "./again.server";

/**
 * The night's result of the radar, read together from the recording, the catalogue, the Queue, the
 * sources and the gap search's memory, and stored. No model is asked, and nothing is written but the
 * result. A read that keeps failing fails the night: half a result would look like a quiet week.
 */
export async function computeNight(
  now: string,
  began: string,
  waiting: Strip["waiting"],
  waits?: readonly number[],
): Promise<RadarResult> {
  const read = <T>(ask: () => Promise<T>) => again(ask, waits);
  const services = serverServices();
  const { radar } = services;
  const at = new Date(now);
  const since = recordedSince(at.getTime());
  const documents = await read(() => services.backend.documents());
  const [recorded, facts, queued, drones, sources, networks] = await Promise.all([
    read(() => radar.recorded(since)),
    read(() => radar.facts(since)),
    read(() => radar.queuedNames()),
    read(() => documents.load("drones")),
    read(() => documents.load("sources")),
    echoNetworks(documents, at, read),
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
    networks,
    searches: await read(() => figureSearches(stored, at)),
  });
  const result = await inSteps(steps);
  const night = { night: now.slice(0, 10), computedAt: new Date().toISOString(), result };
  // The same night written twice is written once.
  await read(() => radar.saveNight(night));
  return result;
}

/** Which outlets carry each other's text; undefined when it cannot be read, which the page says. */
async function echoNetworks(
  documents: ServerDocumentStore,
  at: Date,
  read: <T>(ask: () => Promise<T>) => Promise<T>,
): Promise<ReadonlyMap<string, string> | undefined> {
  try {
    return await read(async () => {
      // It never throws, and says in its note what it could not read.
      const { ctx, snapshot, note } = await loadIndependence(documents, at);
      if (!snapshot) throw new Error(note);
      return ctx.networks;
    });
  } catch {
    return undefined;
  }
}

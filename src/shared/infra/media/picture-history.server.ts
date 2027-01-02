import { dayOf, everyDay, wrongByDay } from "@/entities/media/filter-history";
import { JUNK_STOP_RATE, junkDecided } from "@/entities/media/junk-filter";
import { KIND_STOP_RATE, kindDecided } from "@/entities/media/kind-check";
import {
  IMAGE_VECTOR_MODEL,
  peopleDecided,
  SET_ASIDE_ERROR_BUDGET,
  VERSIONS_BACK,
} from "@/entities/media/people-filter";
import type { PictureHistoryReport } from "@/shared/contracts/picture-history-report";
import { serverServices } from "@/shared/infra/server-services.server";
import { imageFeaturesUrl } from "./image-features.server";

/** How many days the charts reach back, and how many runs of the image service they show. */
const DAYS = 30;
const RUNS = 100;
const DAY_MS = 86_400_000;

/**
 * What the charts on the Images page show. What was set aside per day is what the ledger says was decided
 * that day. Who was wrong is counted from what is known of the pictures now, whichever version set them
 * aside, so an earlier day changes when an analyst corrects the reader.
 */
export async function pictureHistoryReport(now = Date.now()): Promise<PictureHistoryReport> {
  const { peopleFilter, junkFilter, kindCheck, pictureHistory } = serverServices();
  const since = dayOf(now - (DAYS - 1) * DAY_MS);
  const to = dayOf(now);
  const [perDay, people, junk, kind, peopleVersions, junkVersions, kindVersions, runs] =
    await Promise.all([
      pictureHistory.setAsidePerDay(since),
      peopleFilter.answers(IMAGE_VECTOR_MODEL),
      junkFilter.setAside(),
      kindCheck.setAside(),
      peopleFilter.versions(VERSIONS_BACK),
      junkFilter.versions(VERSIONS_BACK),
      kindCheck.versions(VERSIONS_BACK),
      pictureHistory.serviceRuns(RUNS),
    ]);
  const filters = [
    {
      filter: "people" as const,
      wrong: wrongByDay(peopleDecided(people)),
      limit: SET_ASIDE_ERROR_BUDGET,
      versions: peopleVersions,
    },
    {
      filter: "junk" as const,
      wrong: wrongByDay(junkDecided(junk)),
      limit: JUNK_STOP_RATE,
      versions: junkVersions,
    },
    {
      filter: "kind" as const,
      wrong: wrongByDay(kindDecided(kind)),
      limit: KIND_STOP_RATE,
      versions: kindVersions,
    },
  ].map((f) => ({
    ...f,
    wrong: f.wrong.filter((w) => w.day >= since),
    versions: f.versions
      .filter((v) => dayOf(v.createdAt) >= since)
      .map(({ version, createdAt, state, heldOut }) => ({ version, createdAt, state, heldOut }))
      .reverse(),
  }));
  // All the charts begin on the first day any filter has something to show.
  const from = [
    to,
    ...perDay.map((d) => d.day),
    ...filters.flatMap((f) => [
      ...f.wrong.map((w) => w.day),
      ...f.versions.map((v) => dayOf(v.createdAt)),
    ]),
  ].sort()[0]!;
  return {
    from,
    to,
    filters: filters.map((f) => ({
      ...f,
      setAside: everyDay(
        perDay.filter((d) => d.filter === f.filter),
        from,
        to,
      ),
    })),
    service: { set: imageFeaturesUrl() !== undefined, runs: runs.reverse() },
  };
}

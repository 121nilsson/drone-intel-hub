import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone, RFLink } from "@/entities/drone/types";
import { toRFLink } from "@/entities/normalization/apply";
import { BANDS_READER } from "@/entities/normalization/frequency-text";
import { normalizeRF } from "@/entities/normalization/rf";
import type { DispatchRepository, DroneRepository } from "@/shared/contracts/repository";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { rereadBands, resetBandsReread } from "@/shared/infra/ingest/bands-reread.server";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { stageReanalysis } from "@/shared/infra/ingest/retraction";
import { bandsReadBefore } from "@/shared/infra/ingest/requeue";

const post = (over: Partial<RawDispatch> = {}): RawDispatch => ({
  id: "p1",
  sourceId: "s",
  sourceName: "Source",
  externalId: "p1",
  url: "https://example.com/p1",
  text: "The Moth hears the 5 MHz-6 GHz spectrum.",
  createdAt: "2026-12-19T05:00:00Z",
  status: "processed",
  ...over,
});

/** An archive of which the queue holds nothing until a post is preloaded, as the sync's window. */
function archive(posts: RawDispatch[]) {
  const held: RawDispatch[] = [];
  const dispatches = {
    list: () => held,
    preload: async (ids: string[]) =>
      void held.push(...posts.filter((p) => ids.includes(p.id) && !held.includes(p))),
    update: (id: string, patch: Partial<RawDispatch>) =>
      void Object.assign(
        held.find((p) => p.id === id)!,
        patch,
      ),
  } as unknown as DispatchRepository;
  const postsMentioning = vi.fn(async (term: string) =>
    posts
      .filter((p) => p.text.toLowerCase().includes(term.toLowerCase()))
      .map((p) => ({ id: p.id, text: p.text }) as VerificationPostRow),
  );
  return { dispatches, verification: { postsMentioning }, postsMentioning };
}

beforeEach(resetBandsReread);
const clear = async () => true;
const held = async () => false;

describe("posts whose frequencies an earlier reader misread", () => {
  it("are handed back from the whole archive, up to the limit, and once", async () => {
    const posts = [post(), post({ id: "p2", text: "Діапазон 200–8800 МГц." })];
    const { dispatches, verification, postsMentioning } = archive(posts);
    expect(await rereadBands(dispatches, verification, clear, 1)).toBe(1);
    expect(await rereadBands(dispatches, verification, clear, 25)).toBe(1);
    expect(posts.every((p) => p.status === "pending" && p.reanalyze)).toBe(true);
    // As processPending files them.
    for (const p of posts) Object.assign(p, { status: "processed", bandsReader: BANDS_READER });
    expect(await rereadBands(dispatches, verification, clear, 25)).toBe(0);
    // Nothing is left, so the archive is not searched again while this process runs.
    const searches = postsMentioning.mock.calls.length;
    expect(await rereadBands(dispatches, verification, clear, 25)).toBe(0);
    expect(postsMentioning.mock.calls.length).toBe(searches);
  });

  it("wait while the re-read of the archive is held, unless this version read them", async () => {
    const posts = [post(), post({ id: "p2", pipelineVersion: PIPELINE_VERSION })];
    const { dispatches, verification } = archive(posts);
    expect(await rereadBands(dispatches, verification, held, 25)).toBe(1);
    expect(posts.map((p) => p.status)).toEqual(["processed", "pending"]);
    // Held is not done: it is asked again, and let through when the hold ends.
    expect(await rereadBands(dispatches, verification, held, 25)).toBe(0);
    expect(await rereadBands(dispatches, verification, clear, 25)).toBe(1);
  });

  it("searches nothing when the run has no room for them", async () => {
    const { dispatches, verification, postsMentioning } = archive([post()]);
    expect(await rereadBands(dispatches, verification, clear, 0)).toBe(0);
    expect(postsMentioning).not.toHaveBeenCalled();
    expect(await rereadBands(dispatches, verification, clear, 5)).toBe(1);
  });

  it("are only those processed, with a text the reader reads otherwise now", () => {
    expect(bandsReadBefore(post())).toBe(true);
    expect(bandsReadBefore(post({ text: "a 2.4 GHz link" }))).toBe(false);
    expect(bandsReadBefore(post({ status: "irrelevant" }))).toBe(false);
    expect(bandsReadBefore(post({ status: "pending" }))).toBe(false);
    expect(bandsReadBefore(post({ bandsReader: BANDS_READER }))).toBe(false);
  });
});

describe("the frequencies such a post left on its entry", () => {
  const bands = (...labels: string[]): RFLink[] => labels.map((b) => toRFLink(normalizeRF(b)));
  /** The entry's bands as the new reading of the post finds them. */
  function left(rf: RFLink[], d: RawDispatch, elsewhere?: (id: string, mhz: number) => boolean) {
    const moth = { id: "moth", name: "Moth", specs: [], components: [], rf } as unknown as Drone;
    const drones = { get: () => moth, list: () => [moth], search: () => [] };
    return stageReanalysis(d, drones as unknown as DroneRepository, new Set(), elsewhere)
      .drones.get("moth")!
      .rf.map((l) => l.band);
  }
  const filed = (over: Partial<RawDispatch> = {}) => post({ droneIds: ["moth"], ...over });

  it("are taken off when its text does not state them", () => {
    const rf = bands("5 MHZ", "6 GHZ", "5 MHz", "6 GHz", "2.4 GHz", "J band (6 GHz)");
    expect(left(rf, filed())).toEqual(["2.4 GHz", "J band (6 GHz)"]);
    // The old reader took the figure beside the unit alone, and a width of spectrum for a place.
    expect(left(bands("950 MHZ"), filed({ text: "on 915-950 MHz" }))).toEqual([]);
    expect(left(bands("50 MHZ"), filed({ text: "opens 50 MHz of cellular spectrum" }))).toEqual([]);
  });

  it("stay when another report states them, the post is not on the entry, or it was read anew", () => {
    const rf = bands("5 MHZ", "6 GHZ");
    expect(left(rf, filed(), (_, mhz) => mhz === 6000)).toEqual(["6 GHZ"]);
    expect(left(rf, post())).toEqual(["5 MHZ", "6 GHZ"]);
    expect(left(rf, filed({ bandsReader: BANDS_READER }))).toEqual(["5 MHZ", "6 GHZ"]);
  });
});

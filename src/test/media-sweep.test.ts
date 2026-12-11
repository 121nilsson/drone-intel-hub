import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MediaAsset } from "@/entities/media/types";
import type { MediaStore } from "@/shared/contracts/media-store";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { setMediaStore } from "@/shared/infra/media/select.server";
import { runMediaSweep } from "@/shared/infra/media/sweep.server";
import { setServerServices } from "@/shared/infra/server-services.server";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const hex = (c: string) => c.repeat(64);
const asset = (
  id: string,
  hoursOld: number,
  referenced: boolean,
): MediaAsset & { ref: boolean } => ({
  id,
  mime: "image/png",
  bytes: 1000,
  width: 200,
  height: 200,
  thumb: false,
  storedAt: new Date(NOW - hoursOld * 3_600_000).toISOString(),
  firstDispatchId: "d",
  ref: referenced,
});

let files: Set<string>;
let records: Map<string, MediaAsset & { ref: boolean }>;
let removedBy: [string, string][];
let events: { action: string; after?: unknown }[];

beforeEach(() => {
  files = new Set();
  records = new Map();
  removedBy = [];
  events = [];
  const store: MediaStore = {
    available: true,
    put: async () => {},
    get: async () => null,
    remove: async (id) => void files.delete(id),
    list: async () => [...files],
  };
  setMediaStore(store);
  setServerServices({
    backend: { capabilities: { sql: true } } as never,
    ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e as never), "e1") },
    media: {
      ...nullMediaRepo,
      getMany: async (ids) => ids.flatMap((i) => records.get(i) ?? []),
      markRemoved: async (id, by) => void removedBy.push([id, by]),
      // Same contract as the SQL: unreferenced, stored before the cut, bytes still present.
      orphans: async (before) =>
        [...records.values()]
          .filter((a) => !a.ref && a.storedAt < before && !a.removed)
          .map((a) => a.id),
    },
  });
});
afterEach(() => {
  setMediaStore(null);
  setServerServices(null);
  delete process.env["MEDIA_COLLECTION"];
});

describe("runMediaSweep", () => {
  it("removes only unreferenced assets older than a day and records them as swept", async () => {
    for (const a of [
      asset(hex("a"), 48, false),
      asset(hex("b"), 2, false),
      asset(hex("c"), 48, true),
    ]) {
      records.set(a.id, a);
      files.add(a.id);
    }
    const r = await runMediaSweep({ now: NOW });
    expect(r).toMatchObject({ ran: true, removed: 1, bytes: 1000, unrecorded: 0 });
    expect([...files].sort()).toEqual([hex("b"), hex("c")]);
    expect(removedBy).toEqual([[hex("a"), "sweep"]]);
  });

  it("counts files with no record and leaves them alone", async () => {
    files.add(hex("d"));
    const r = await runMediaSweep({ now: NOW });
    expect(r.unrecorded).toBe(1);
    expect(files.has(hex("d"))).toBe(true);
  });

  it("deletes the bytes a removal left behind", async () => {
    const a = {
      ...asset(hex("e"), 48, true),
      removed: { at: "2026-12-10T00:00:00.000Z", by: "analyst" },
    };
    records.set(a.id, a as never);
    files.add(a.id);
    const r = await runMediaSweep({ now: NOW });
    expect(r.leftovers).toBe(1);
    expect(files.has(a.id)).toBe(false);
    // The record is not re-marked: an analyst's removal stays an analyst's.
    expect(removedBy).toEqual([]);
  });

  it("does nothing when the switch is off", async () => {
    process.env["MEDIA_COLLECTION"] = "off";
    records.set(hex("a"), asset(hex("a"), 48, false));
    files.add(hex("a"));
    const r = await runMediaSweep({ now: NOW });
    expect(r.ran).toBe(false);
    expect(files.has(hex("a"))).toBe(true);
    expect(events).toEqual([]);
  });

  it("writes one heartbeat per run with the counts", async () => {
    records.set(hex("a"), asset(hex("a"), 48, false));
    files.add(hex("a"));
    await runMediaSweep({ now: NOW });
    expect(events.map((e) => e.action)).toEqual(["media_sweep_run"]);
    expect(events[0]!.after).toEqual({ removed: 1, bytes: 1000, unrecorded: 0, leftovers: 0 });
  });
});

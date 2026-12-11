import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

export const NOW = new Date("2026-12-11T12:00:00.000Z");
export const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

let counter = 0;
export function post(over: Partial<RawDispatch> = {}): RawDispatch {
  const n = ++counter;
  const sourceId = over.sourceId ?? "src-a";
  return {
    id: `${sourceId}|${n}`,
    sourceId,
    sourceName: over.sourceName ?? `Outlet ${sourceId}`,
    externalId: String(n),
    url: `https://example.test/${sourceId}/${n}`,
    text: "weather appeared today in the region",
    createdAt: daysAgo(1),
    status: "irrelevant",
    processedAt: daysAgo(1),
    ...over,
  };
}

export const droneWithVerifiedClaimOn = (postId: string): Drone =>
  ({
    id: "d1",
    name: "Alpha",
    aliases: [],
    specs: [
      {
        key: "range",
        label: "Range",
        discoveredBy: "ai",
        claims: [
          {
            id: "c1",
            value: "5",
            source: "x",
            sourceId: postId,
            verification: { state: "verified" },
          },
        ],
      },
    ],
    counterpartIds: [],
  }) as unknown as Drone;

/** A backend whose document store holds `dispatches` and `drones`, and a ledger that remembers. */
export async function setup(dispatches: RawDispatch[], drones: Drone[] = []) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", dispatches);
  const events: (LedgerRecord & { id: string; at: string })[] = [];
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({
    backend,
    ledger: {
      ...nullLedgerRepo,
      append: async (e) => {
        events.push({ ...e, id: `e${events.length}`, at: new Date().toISOString() });
        return `e${events.length}`;
      },
      byActions: async (actions: readonly string[]) =>
        [...events].reverse().filter((e) => actions.includes(e.action)) as never,
    },
  });
  return {
    events,
    dispatch: async (id: string) =>
      ((await store.load("dispatches")) ?? []).find((d) => d.doc.id === id)!.doc as RawDispatch,
  };
}

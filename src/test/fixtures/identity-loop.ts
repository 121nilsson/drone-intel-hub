import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { CatalogAction, CatalogActionRepo } from "@/shared/contracts/catalog-action-repo";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

/**
 * The catalogue, the archive, the action journal and the ledger faked in memory, for a test of an
 * identity loop that runs on the server. The archive answers per name (`reports`), so a test can
 * say which name the reports use.
 */

export function memoryJournal(
  at: string,
): CatalogActionRepo & { rows: Map<string, CatalogAction> } {
  const rows = new Map<string, CatalogAction>();
  let n = 0;
  const move = (id: string, from: CatalogAction["status"], patch: Partial<CatalogAction>) => {
    const r = rows.get(id);
    if (!r || r.status !== from) return false;
    rows.set(id, { ...r, ...patch });
    return true;
  };
  return {
    rows,
    async begin(a) {
      const id = `act-${++n}`;
      rows.set(id, {
        ...a,
        id,
        at,
        status: "intent",
        ledgerEventId: null,
        revertedAt: null,
        revertedBy: null,
      });
      return id;
    },
    async markApplied(id, left) {
      const r = rows.get(id);
      return move(id, "intent", { status: "applied", forward: { ...r!.forward, left } });
    },
    async markFailed(id) {
      return move(id, "intent", { status: "failed" });
    },
    async markReverted(id, by) {
      return move(id, "applied", { status: "reverted", revertedBy: by });
    },
    async linkLedgerEvent() {},
    async get(id) {
      return rows.get(id) ?? null;
    },
    async openIntents() {
      return [];
    },
  };
}

export type ReportsByName = Record<string, VerificationPostRow[]>;

export async function identityLoopSetup(
  drones: Drone[],
  opts: {
    reports?: ReportsByName;
    dispatches?: RawDispatch[];
    at: string;
    /** The posts filed under each entry. */
    filed?: ReportsByName;
    /** The posts still in the archive, by id; without it none is found by id. */
    texts?: () => { id: string; text: string; status?: string }[];
    /** Earlier ledger events, as byActions returns them. */
    history?: AutonomyEvent[];
  },
) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", opts.dispatches ?? []);
  Object.assign(store, {
    loadByIds: async (c: "drones" | "dispatches", ids: string[]) =>
      ((await store.load(c)) ?? []).filter((v) => ids.includes((v.doc as { id: string }).id)),
  });
  const events: LedgerRecord[] = [];
  const journal = memoryJournal(opts.at);
  const read: string[] = [];
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  let reports = opts.reports ?? {};
  setServerServices({
    backend,
    verification: {
      ...nullVerificationRepo,
      postTexts: async (ids) =>
        (opts.texts?.() ?? [])
          .filter((p) => ids.includes(p.id))
          .map((p) => ({ ...p, created_at: new Date(opts.at) })),
      postsFiledUnder: async (droneId) => opts.filed?.[droneId] ?? [],
      postsNeverLookedAt: async () => [],
      pageDates: async () => [],
      recordUsage: async () => {},
      postsMentioning: async (name: string) => {
        read.push(name);
        return reports[name] ?? [];
      },
    },
    ledger: {
      ...nullLedgerRepo,
      append: async (e: LedgerRecord) => (events.push(e), `e${events.length}`),
      byActions: async (actions: readonly string[]) =>
        (opts.history ?? []).filter((e) => actions.includes(e.action)),
    },
    catalogActions: journal,
  });
  const load = async () => ((await store.load("drones")) ?? []).map((d) => d.doc);
  return {
    /** What the archive says from now on. */
    setReports: (next: ReportsByName) => {
      reports = next;
    },
    read,
    events,
    journal,
    store,
    stored: async (id: string) => (await load()).find((d) => d.id === id),
    all: load,
    dispatches: async () =>
      ((await store.load("dispatches")) ?? []).map((d) => d.doc as RawDispatch),
  };
}

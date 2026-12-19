import { afterEach, expect, it, vi } from "vitest";
import type { StorageBackend } from "@/shared/contracts/backend";
import { nullSourceSyncRepo } from "@/shared/infra/null-repos/sourceSync";
import { setServerServices } from "@/shared/infra/server-services.server";
import { fetchAllSources } from "@/shared/infra/sources/fetch-posts.server";
import { runAutoSync, runScheduledAutoSync } from "@/shared/infra/sources/source-sync.server";
import { PostgresStore } from "@/shared/infra/postgres/postgres-store.server";
import { scheduledDispatchCapture } from "@/shared/infra/dispatch-capture/capture-event.server";
import { DocumentConflictError } from "@/shared/contracts/store";
import { captured, epochId, rawDispatch } from "./fixtures/dispatch-capture";
import sourceSyncTask from "../../tasks/sources/sync";

vi.mock("nitro/task", () => ({ defineTask: (task: unknown) => task }));
vi.mock("@/shared/infra/postgres/migrate.server", () => ({ ensureMigrated: async () => {} }));
vi.mock("@/shared/infra/task-runs.server", () => ({
  syncOutcome: () => {},
  recordTaskRun: async (_name: string, _origin: string, run: () => unknown) => run(),
}));

vi.mock("@/shared/infra/sources/fetch-posts.server", () => ({
  fetchAllSources: vi.fn(async () => ({ reports: [] })),
}));

const sqlFixture = vi.hoisted(() => ({
  statements: [] as { sql: string; args: unknown[] }[],
  existing: false,
}));
vi.mock("@/shared/infra/postgres/db.server", () => {
  const tag = (chunks: TemplateStringsArray, ...args: unknown[]) => {
    const sql = chunks.join("?");
    sqlFixture.statements.push({ sql, args });
    if (sql.includes("insert into dispatches")) return [{ rev: sqlFixture.existing ? 1 : 0 }];
    return [];
  };
  return {
    db: () => ({
      begin: (callback: (tx: unknown) => unknown) =>
        callback(
          Object.assign(tag, {
            json: (payload: unknown) => payload,
            unsafe: async () => [{ rev: 0 }],
          }),
        ),
    }),
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  setServerServices(null);
  sqlFixture.statements = [];
  sqlFixture.existing = false;
});

it("supplies capture only from the scheduled sync, after the SQL throttle grants the slot", async () => {
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => {
      throw new Error("mocked worker");
    },
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  const claimSlot = vi.fn(async () => true);
  setServerServices({ backend, sourceSync: { ...nullSourceSyncRepo, claimSlot } });
  vi.stubEnv("DISPATCH_CAPTURE", "on");
  vi.stubEnv("DISPATCH_CAPTURE_EPOCH_ID", epochId);
  await runAutoSync({ force: false });
  await runAutoSync({ force: true, scheduled: true } as { force: boolean });
  await runScheduledAutoSync(500);
  expect(
    vi.mocked(fetchAllSources).mock.calls.map(([, opts]) => typeof opts?.prepareCapture),
  ).toEqual(["undefined", "undefined", "function"]);
  claimSlot.mockResolvedValue(false);
  await runScheduledAutoSync(500);
  expect(fetchAllSources).toHaveBeenCalledTimes(3);
});

it("keeps a developer task HTTP payload from enabling scheduled capture", async () => {
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => {
      throw new Error("mocked worker");
    },
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({
    backend,
    sourceSync: { ...nullSourceSyncRepo, claimSlot: async () => true },
  });
  vi.stubEnv("DISPATCH_CAPTURE", "on");
  vi.stubEnv("DISPATCH_CAPTURE_EPOCH_ID", epochId);
  vi.stubEnv("PROD", false);
  await sourceSyncTask.run({ name: "sources:sync", payload: { scheduledTime: 123 }, context: {} });
  expect(vi.mocked(fetchAllSources).mock.calls[0]?.[1]).not.toHaveProperty("prepareCapture");
  vi.stubEnv("PROD", true);
  await sourceSyncTask.run({ name: "sources:sync", payload: {}, context: {} });
  await sourceSyncTask.run({ name: "sources:sync", payload: { scheduledTime: 123 }, context: {} });
  expect(vi.mocked(fetchAllSources).mock.calls[1]?.[1]).not.toHaveProperty("prepareCapture");
  expect(vi.mocked(fetchAllSources).mock.calls[2]?.[1]?.prepareCapture).toBeTypeOf("function");
});

it("allows only in-process scheduled capture on insert and leaves existing capture untouched on every conflict update", async () => {
  vi.stubEnv("DISPATCH_CAPTURE", "on");
  vi.stubEnv("DISPATCH_CAPTURE_EPOCH_ID", epochId);
  const store = new PostgresStore();
  const forged = captured().dispatch;
  await store.put("dispatches", forged, null);
  const insertStatements = () =>
    sqlFixture.statements.filter(({ sql }) => sql.includes("insert into dispatches"));
  expect(insertStatements()[0]?.args[6]).not.toHaveProperty("capture");
  const authorized = { ...rawDispatch };
  expect(scheduledDispatchCapture()?.(authorized, authorized.text)).toBeTypeOf("function");
  await store.put("dispatches", authorized, null);
  expect(insertStatements()[1]?.args[6]).toHaveProperty("capture");
  const sql = insertStatements()[1]?.sql ?? "";
  expect(sql).toContain("on conflict (id) do update");
  expect(sql).toContain("jsonb_set(excluded.data, '{capture}', dispatches.data->'capture')");
  expect(sql).toContain("else excluded.data - 'capture'");
  sqlFixture.existing = true;
  await expect(store.put("dispatches", authorized, null)).rejects.toBeInstanceOf(
    DocumentConflictError,
  );
  await store.put("dispatches", { ...authorized, status: "processed" }, 0);
  expect(insertStatements().at(-1)?.args[6]).not.toHaveProperty("capture");
});

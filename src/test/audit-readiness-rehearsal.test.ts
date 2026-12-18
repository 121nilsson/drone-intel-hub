// @vitest-environment jsdom
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  lstatSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { captureLogPrefix } from "@/entities/dispatch/capture-contract";
import { retainDispatchExcerpt } from "@/entities/dispatch/capture-retention";
import { reviewClaim, moveClaim } from "@/entities/drone/claim-review";
import type { Extraction } from "@/entities/drone/types";
import { sha256 } from "@/entities/provenance/contract";
import { locator } from "@/entities/provenance/readiness-contract";
import type { AuditReadinessReport } from "@/entities/provenance/readiness-assessment";
import { dispatchClaimLineageEnabled } from "@/shared/infra/autonomy/switches.server";
import { scheduledDispatchCapture } from "@/shared/infra/dispatch-capture/capture-event.server";
import { collectSource, type Fetcher } from "@/shared/infra/ingest/collect";
import { processPending } from "@/shared/infra/ingest/process-pending";
import { observeClaimLineage } from "@/shared/infra/postgres/claim-lineage-observer.server";
import { observeDispatchRow } from "@/shared/infra/postgres/dispatch-capture-observer.server";
import {
  LocalCandidateRepository,
  LocalDispatchRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import type { MonitoredSource } from "@/entities/source/types";
import { auditBundle, recordFile } from "./fixtures/audit-readiness";
import {
  dataset,
  dockerAt,
  epochId,
  fixtureEvidence,
  fixtureId,
  rawDispatch,
  stream,
  capturedAt,
} from "./fixtures/dispatch-capture";
import {
  droneFixture,
  extraction,
  fakeDatabase,
  now,
  reportText,
  spec,
  specTwo,
} from "./fixtures/claim-lineage";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
});

function runOffline(directory: string, digest: string, json = true) {
  return spawnSync(
    process.execPath,
    [
      "scripts/audit-readiness.ts",
      "--input-dir",
      directory,
      "--manifest-digest",
      digest,
      ...(json ? ["--json"] : []),
    ],
    {
      encoding: "utf8",
      timeout: 10_000,
      maxBuffer: 2 * 1024 * 1024,
      env: { SystemRoot: process.env["SystemRoot"] },
      windowsHide: true,
    },
  );
}

function withArtifacts<T>(
  rehearse: (root: string, add: (name: string, bytes: Buffer) => void) => T,
) {
  const parent = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(parent, "phase2d-offline-"));
  const identity = lstatSync(root);
  const files = new Set<string>();
  try {
    return rehearse(root, (name, bytes) => {
      if (!/^sha256-[a-f0-9]{64}\.json$/.test(name)) throw new Error("unsafe fixture locator");
      const path = join(root, name);
      writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
      files.add(path);
    });
  } finally {
    const current = lstatSync(root);
    if (
      current.isDirectory() &&
      !current.isSymbolicLink() &&
      current.ino === identity.ino &&
      current.dev === identity.dev &&
      realpathSync.native(root) === root
    ) {
      for (const path of files) unlinkSync(path);
      rmdirSync(root);
    } else {
      expect.fail("fixture directory ownership no longer established");
    }
  }
}

it("rehearses collection, queue processing, analyst moves, retention and independent offline comparisons", async () => {
  vi.stubEnv("DISPATCH_CAPTURE", undefined);
  vi.stubEnv("DISPATCH_CLAIM_LINEAGE", undefined);
  vi.stubEnv("DISPATCH_CAPTURE_EPOCH_ID", undefined);
  vi.stubEnv("DATABASE_URL", undefined);
  vi.stubEnv("DISPATCH_OBSERVER_DATABASE_URL", undefined);
  expect(scheduledDispatchCapture()).toBeUndefined();
  expect(dispatchClaimLineageEnabled()).toBe(false);

  let id = 10000;
  vi.spyOn(crypto, "randomUUID").mockImplementation(
    () => fixtureId(id++) as ReturnType<Crypto["randomUUID"]>,
  );
  vi.setSystemTime(new Date(capturedAt));
  const source: MonitoredSource = {
    id: rawDispatch.sourceId,
    platform: "RSS",
    name: "Synthetic fixture",
    handle: "fixture",
    domain: "Air",
    notes: "",
  };
  const fetcher: Fetcher = async () => ({
    ok: true,
    posts: [{ id: rawDispatch.externalId, text: reportText, url: rawDispatch.url }],
  });
  const control = new LocalDispatchRepository();
  await collectSource(source, fetcher, control, { collectorEnvironment: "server" });
  expect(control.list()[0]?.capture).toBeUndefined();

  const store = new LocalStorageStore();
  const dispatches = new LocalDispatchRepository();
  const candidates = new LocalCandidateRepository();
  const catalog = new LocalDroneRepository();
  await store.seed("drones", [
    {
      ...droneFixture(),
      specs: [
        {
          key: "span-alternate",
          label: "Alternate span",
          discoveredBy: "seed",
          unit: "m",
          claims: [],
        },
      ],
    },
  ]);
  await Promise.all([dispatches.attach(store), candidates.attach(store), catalog.attach(store)]);
  const log: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  const captureOutput = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((chunk, encoding, callback) => {
      if (typeof chunk === "string" && chunk.startsWith(captureLogPrefix)) {
        log.push(`${dockerAt} ${chunk}`);
        return true;
      }
      return typeof encoding === "function"
        ? write(chunk, encoding)
        : write(chunk, encoding, callback);
    });

  // These process-local stubs exercise the existing switches without production wiring.
  vi.stubEnv("DISPATCH_CAPTURE", "on");
  vi.stubEnv("DISPATCH_CLAIM_LINEAGE", "on");
  vi.stubEnv("DISPATCH_CAPTURE_EPOCH_ID", epochId);
  const prepareCapture = scheduledDispatchCapture();
  if (!prepareCapture) throw new Error("scheduled capture did not start in the fixture");
  const scheduled = { collectorEnvironment: "server" as const, prepareCapture };
  const collection = await collectSource(source, fetcher, dispatches, scheduled);
  expect(collection.stored).toBe(1);
  const repeat = await collectSource(source, fetcher, dispatches, scheduled);
  expect(repeat.stored + repeat.duplicates).toBe(0);
  await dispatches.flush();
  captureOutput.mockRestore();
  expect(log).toHaveLength(1);
  const retained = retainDispatchExcerpt(Buffer.from(log.join("")), stream, now().toISOString());
  const receipt = retained.receipts[0]!;
  expect(receipt.event).toMatchObject({ acceptance: "optimistic_cache", epochId });

  const syntheticExtraction: Extraction = {
    ...extraction,
    systemExtractions: [
      {
        matchId: "private-lark",
        name: "Fixture Lark",
        specs: [spec],
        rfBands: [],
        confidence: 0.96,
      },
      { name: "Swift-42", specs: [specTwo], rfBands: [], confidence: 0.96 },
    ],
  };
  const tier = {
    extract: async () => structuredClone(syntheticExtraction),
    label: "synthetic",
    tier: 1 as const,
  };
  const dependencies = {
    drones: catalog,
    candidates,
    tier1: tier,
    tier2: { ...tier, tier: 2 as const },
    heuristic: tier,
    autoMergeThreshold: 0.85,
    autoPromoteThreshold: 0.9,
    autoDiscardThreshold: 0.4,
    escalationThreshold: 0.6,
  };
  const processed = await processPending(dispatches, dependencies, 2, {
    claimLineage: dispatchClaimLineageEnabled(),
  });
  expect(processed).toMatchObject({ processed: 1, merged: 1 });
  await Promise.all([dispatches.flush(), candidates.flush(), catalog.flush()]);
  expect(candidates.list()).toHaveLength(2);
  expect(catalog.list()).toHaveLength(2);
  const origin = catalog.get("private-lark")!;
  const original = origin.specs.find(({ key }) => key === spec.key)!.claims[0]!;
  const moved = moveClaim(
    origin,
    spec.key,
    original,
    "span-alternate",
    "7 m",
    now().toISOString(),
  )!;
  catalog.upsert(moved);
  await catalog.flush();

  const mock = fakeDatabase({
    dispatches: (await store.load("dispatches"))!,
    candidates: (await store.load("candidates"))!,
    drones: (await store.load("drones"))!,
  });
  const binding = {
    profile: dataset,
    receipt,
    receiptDigest: sha256(fixtureEvidence("receipt", receipt).bytes),
  };
  const row = await observeDispatchRow(mock.db, { ...binding, dispatchId: rawDispatch.id }, now);
  const selectors = catalog.list().flatMap((doc) =>
    doc.specs.flatMap(({ key, claims }) =>
      claims.flatMap((claim) =>
        claim.processingLineage
          ? [
              {
                dispatchId: rawDispatch.id,
                candidateId: claim.processingLineage.candidateId,
                claim: { droneId: doc.id, specKey: key, claimId: claim.id! },
                ...(doc.id === origin.id && {
                  movePeer: {
                    droneId: doc.id,
                    specKey: "span-alternate",
                    claimId: moved.specs.find(({ key }) => key === "span-alternate")!.claims[0]!
                      .id!,
                  },
                }),
              },
            ]
          : [],
      ),
    ),
  );
  expect(selectors).toHaveLength(2);
  const lineage = await Promise.all(
    selectors.map((selector) => observeClaimLineage(mock.db, { ...binding, selector }, now)),
  );
  expect(lineage.every(({ snapshot }) => snapshot.state === "observed")).toBe(true);
  expect(mock.begin.mock.calls.map(([mode]) => mode)).toEqual([
    "read only",
    "isolation level repeatable read read only",
    "isolation level repeatable read read only",
  ]);
  const bundle = auditBundle(receipt, lineage, [recordFile("row", row)]);
  const manifestDigest = bundle.save(bundle.manifest);
  const root = withArtifacts((path, add) => {
    for (const [digest, bytes] of bundle.files) add(locator(digest), bytes);
    const prior = bundle.files.get(manifestDigest)!;
    expect(() => add(locator(manifestDigest), Buffer.from("overwrite"))).toThrow(/EEXIST/);

    const json = runOffline(path, manifestDigest);
    expect(json.error?.message).toBeUndefined();
    expect(json.status, json.stderr).toBe(2);
    const output = JSON.parse(json.stdout) as AuditReadinessReport;
    expect(output.readiness).toBe("not_ready");
    if (!("checks" in output) || !output.checks) throw new Error("Missing CLI report");
    expect(output.coverage.corroborated).toBe(output.coverage.required);
    expect(
      output.checks.filter(({ predicate }) => predicate === "processing_execution_binding"),
    ).toEqual([
      expect.objectContaining({ state: "unavailable" }),
      expect.objectContaining({ state: "unavailable" }),
    ]);
    expect(
      output.checks.find(({ predicate }) => predicate === "analyst_move_relationship")?.state,
    ).toBe("corroborated");
    expect(output.retainedObservations.lineage).toHaveLength(2);
    expect(output.integrations).toMatchObject({
      disposableRealDatabase: "not_run",
      disposableRealDocker: "not_run",
    });
    expect(json.stdout).not.toMatch(
      /secret\?token|private-lark|fixture_db|fixture_readonly|weighs 3 kg/,
    );
    const human = runOffline(path, manifestDigest, false);
    expect(human.status, human.stderr).toBe(2);
    expect(human.stdout).toContain("analyst_move_relationship");
    expect(human.stdout).toContain("mock_database");
    expect(
      execFileSync(process.execPath, ["scripts/audit-readiness.ts", "--help"], {
        encoding: "utf8",
      }),
    ).toContain("Usage:");
    expect(runOffline(path, "../secret").status).toBe(1);
    expect(runOffline(join(path, "..") + "/../secret", manifestDigest).stderr).not.toContain(
      "secret",
    );
    expect(runOffline(path, manifestDigest).stdout).toBe(json.stdout);
    expect(sha256(prior)).toBe(manifestDigest);
    if (process.env["AUDIT_REHEARSAL_REPORT"] === "1") console.log(human.stdout, json.stdout);
    return path;
  });
  expect(() => lstatSync(root)).toThrow(/ENOENT/);

  // Restore an analyst review in the in-memory rehearsal and observe again. A new snapshot is
  // needed for that occurrence; this does not restore a database, deployment, or volume.
  const restored = reviewClaim(moved, spec.key, original, null)!;
  catalog.upsert(restored);
  await catalog.flush();
  const rerun = fakeDatabase({
    dispatches: (await store.load("dispatches"))!,
    candidates: (await store.load("candidates"))!,
    drones: (await store.load("drones"))!,
  });
  const restoredObservation = await observeClaimLineage(
    rerun.db,
    { ...binding, selector: selectors.find((item) => item.movePeer)! },
    () => new Date("2026-03-01T10:02:26.000Z"),
  );
  const afterRestore = auditBundle(receipt, lineage, [
    recordFile("row", row),
    recordFile("lineage", restoredObservation),
  ]);
  const soloObservation = await observeClaimLineage(
    rerun.db,
    {
      ...binding,
      selector: {
        dispatchId: rawDispatch.id,
        candidateId: restoredObservation.candidateId,
        claim: selectors.find((item) => item.movePeer)!.claim,
      },
    },
    () => new Date("2026-03-01T10:02:27.000Z"),
  );
  const afterSoloRestore = auditBundle(receipt, lineage, [
    recordFile("row", row),
    recordFile("lineage", soloObservation),
  ]);
  expect(soloObservation.movePeer).toBeNull();
  for (const restoredBundle of [afterRestore, afterSoloRestore])
    withArtifacts((path, add) => {
      const manifestDigest = restoredBundle.save(restoredBundle.manifest);
      for (const [digest, bytes] of restoredBundle.files) add(locator(digest), bytes);
      const json = runOffline(path, manifestDigest);
      expect(json.status, json.stderr).toBe(2);
      const output = JSON.parse(json.stdout) as AuditReadinessReport;
      expect(
        "checks" in output &&
          output.checks?.find(({ predicate }) => predicate === "analyst_move_relationship")?.state,
      ).toBe("unavailable");
    });
}, 30_000);

it("reads only regular digest-derived local files with bounded size", () => {
  withArtifacts((path, add) => {
    const hash = sha256("manifest");
    const pathForHash = join(path, locator(hash));
    mkdirSync(pathForHash);
    try {
      const result = runOffline(path, hash);
      expect(result.status, result.stderr).toBe(2);
      expect(result.stdout).toContain("not_regular");
    } finally {
      rmdirSync(pathForHash);
    }
    add(locator(hash), Buffer.alloc(512 * 1024 + 1));
    expect(runOffline(path, hash).stdout).toContain("too_large");
    expect(runOffline(path + "/../secrets", hash).stderr).not.toContain("secrets");
    const alias = join(path, locator(sha256("alias")));
    symlinkSync(path, alias, process.platform === "win32" ? "junction" : "dir");
    try {
      expect(runOffline(path, sha256("alias")).stdout).toContain("unsafe_path");
      expect(runOffline(alias, hash).status).toBe(1);
    } finally {
      unlinkSync(alias);
    }
  });
}, 20_000);

import { once } from "node:events";
import { createConnection } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { z } from "zod";
import { captureLogPrefix } from "@/entities/dispatch/capture-contract";
import { addAnalystClaim, moveClaimToSystem } from "@/entities/drone/claim-review";
import type { Drone, ExtractedSpec, Extraction } from "@/entities/drone/types";
import { PermanentStoreError, type Collection, type CollectionMap } from "@/shared/contracts/store";
import { dispatchClaimLineageEnabled } from "@/shared/infra/autonomy/switches.server";
import { scheduledDispatchCapture } from "@/shared/infra/dispatch-capture/capture-event.server";
import { collectSource, type Fetcher } from "@/shared/infra/ingest/collect";
import { processPending } from "@/shared/infra/ingest/process-pending";
import {
  checkDispatchObserverScope,
  pinnedPostgresTls,
} from "@/shared/infra/postgres/dispatch-capture-observer.server";
import { PostgresStore } from "@/shared/infra/postgres/postgres-store.server";
import {
  LocalCandidateRepository,
  LocalDispatchRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";
import {
  capturePort,
  digest,
  fixtureNames,
  scenario,
  stopUnless,
  uuid,
} from "../../../scripts/phase-2e/contract.ts";

export const workerStages = ["collect", "process", "move", "reanalyse", "retire"] as const;
const request = z
  .object({
    stage: z.enum(workerStages),
    runId: uuid,
    datasetId: uuid,
    epochId: uuid,
    clusterId: z.string().regex(/^[1-9][0-9]{15,19}$/),
    host: z.string(),
    database: z.string(),
    password: z.string().regex(/^[a-f0-9]{64}$/),
    trust: z.object({ ca: z.string().max(16384), certificate: digest }).strict(),
    rows: scenario,
    reviewCandidateForReanalysis: z.boolean().default(true),
  })
  .strict();

const title = "Synthetic Phase 2E Lark";
const secondTitle = "Synthetic Phase 2E Swift";
const syntheticText = "The synthetic Lark drone weighs 3 kg. The synthetic Swift drone spans 2 m.";
const spec: ExtractedSpec = {
  key: "weight",
  label: "Weight",
  unit: "kg",
  value: 3,
  evidence: "weighs 3 kg",
};
const specTwo: ExtractedSpec = {
  key: "wingspan",
  label: "Wingspan",
  unit: "m",
  value: 2,
  evidence: "spans 2 m",
};

function seed(id: string, name: string): Drone {
  const now = new Date().toISOString();
  return {
    id,
    name,
    domain: "Air",
    origin: "SE",
    propulsion: "Unknown",
    summary: "Synthetic.",
    aliases: [],
    operators: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: now,
    updatedAt: now,
    specs: [],
  };
}

function extractor(system: string, otherSystem: string) {
  const extraction: Extraction = {
    name: title,
    matchId: system,
    domain: "Air",
    aliases: [],
    operators: [],
    specs: [spec],
    rfBands: [],
    confidence: 0.96,
    rationale: "synthetic",
    systemExtractions: [
      { matchId: system, name: title, specs: [spec], rfBands: [], confidence: 0.96 },
      { matchId: otherSystem, name: secondTitle, specs: [specTwo], rfBands: [], confidence: 0.96 },
    ],
  };
  return { extract: async () => structuredClone(extraction), label: "synthetic", tier: 1 as const };
}

async function routeCaptureToDockerStdout() {
  // Docker keeps exec stdout separate. PID 1 receives the exact producer bytes over the
  // container's loopback interface and writes them to the actual Docker stdout stream.
  const socket = createConnection({ port: capturePort, host: "127.0.0.1" });
  let relayError = false;
  socket.on("error", () => {
    relayError = true;
  });
  socket.setTimeout(3000, () => socket.destroy(new Error("capture_relay_timeout")));
  await once(socket, "connect");
  const original = process.stdout.write;
  let lines = 0;
  process.stdout.write = ((chunk: unknown) => {
    if (typeof chunk === "string" && chunk.startsWith(captureLogPrefix)) {
      lines++;
      return socket.write(chunk);
    }
    return true;
  }) as typeof process.stdout.write;
  return async () => {
    process.stdout.write = original;
    const closed = once(socket, "close");
    socket.end();
    await closed;
    stopUnless(lines === 3 && !relayError, "capture_relay_incomplete");
  };
}

export async function runWorker(input: unknown) {
  const args = request.parse(input);
  const names = fixtureNames(args.runId);
  stopUnless(
    process.platform === "linux" &&
      process.getuid?.() === 1000 &&
      process.env["PHASE2E_RUN_ID"] === args.runId &&
      args.host === names.host &&
      args.database === names.database &&
      !Object.keys(process.env).some((key) =>
        /^(?:PG|DATABASE_URL|DISPATCH_|NODE_OPTIONS|NODE_TLS_)/.test(key),
      ),
    "worker_environment_mismatch",
  );
  stopUnless(!scheduledDispatchCapture() && !dispatchClaimLineageEnabled(), "default_switch_on");
  // The machine channel carries only bounded typed declarations. Storage failures are asserted
  // separately below. Raw repository diagnostic strings and stacks stay out of captured output.
  console.log = console.info = console.warn = console.error = () => {};
  // The only network client in this process is the exact TLS PostgreSQL client.
  globalThis.fetch = async () => {
    throw new Error("source_and_provider_network_disabled");
  };
  const writer = "phase2e_writer";
  const client = postgres({
    host: names.host,
    port: 5432,
    database: names.database,
    user: writer,
    password: args.password,
    ssl: pinnedPostgresTls(names.host, args.trust),
    max: 1,
    // Keep driver type discovery enabled, as in the application pool, for PostgresStore array parameters.
    prepare: false,
    connect_timeout: 5,
    idle_timeout: 5,
    debug: false,
    onnotice: () => {},
    connection: {
      application_name: "phase2e-fixture",
      statement_timeout: 5000,
      lock_timeout: 1000,
      idle_in_transaction_session_timeout: 5000,
    },
  });
  const primaryId = args.runId + "|" + args.rows.primary;
  const duplicateId = args.runId + "|" + args.rows.duplicate;
  const failedId = args.runId + "|" + args.rows.failed;
  let queued = 0;
  let successful = 0;
  let failed = 0;
  class FixtureStore extends PostgresStore {
    override async put<C extends Collection>(
      collection: C,
      doc: CollectionMap[C],
      revision: number | null,
    ) {
      if (args.stage !== "collect" || collection !== "dispatches")
        return super.put(collection, doc, revision);
      queued++;
      if (doc.id === failedId) {
        failed++;
        throw new PermanentStoreError("synthetic_store_failure");
      }
      if (doc.id === primaryId) await delay(55_000);
      const rev = await super.put(collection, doc, revision);
      successful++;
      return rev;
    }
  }

  try {
    const actual = await client.begin("read only", (tx) =>
      checkDispatchObserverScope(
        tx,
        {
          id: args.datasetId,
          clusterId: args.clusterId,
          database: names.database,
          role: writer,
          host: names.host,
          port: 5432,
        },
        "180006",
      ),
    );
    stopUnless(actual === "role_can_write", "writer_scope_unconfirmed");
    const store = new FixtureStore(() => client);
    const [existingDispatches, existingCandidates, existingDrones] = await Promise.all([
      store.loadPage("dispatches", { offset: 0, limit: 3 }),
      store.loadPage("candidates", { offset: 0, limit: 5 }),
      store.loadPage("drones", { offset: 0, limit: 3 }),
    ]);
    const dispatchRows = existingDispatches?.items ?? [];
    const candidateRows = existingCandidates?.items ?? [];
    const droneRows = existingDrones?.items ?? [];
    const fresh = args.stage === "collect";
    stopUnless(
      fresh
        ? dispatchRows.length === 0 && candidateRows.length === 0 && droneRows.length === 0
        : dispatchRows.length === 2 &&
            dispatchRows.every(
              ({ doc }) =>
                [primaryId, duplicateId].includes(doc.id) && doc.capture?.epochId === args.epochId,
            ) &&
            candidateRows.length <= 4 &&
            candidateRows.every(({ doc }) => doc.dispatchId === primaryId) &&
            droneRows.length === 2 &&
            droneRows.every(({ doc }) =>
              [args.rows.system, args.rows.otherSystem].includes(doc.id),
            ),
      "dataset_rows_outside_fixture_scope",
    );

    const dispatches = new LocalDispatchRepository();
    const candidates = new LocalCandidateRepository();
    const drones = new LocalDroneRepository();
    if (fresh)
      await store.seed("drones", [
        seed(args.rows.system, title),
        seed(args.rows.otherSystem, secondTitle),
      ]);
    await Promise.all([dispatches.attach(store), candidates.attach(store), drones.attach(store)]);

    if (fresh) {
      process.env["DISPATCH_CAPTURE"] = "on";
      process.env["DISPATCH_CAPTURE_EPOCH_ID"] = args.epochId;
      const finishRelay = await routeCaptureToDockerStdout();
      const prepareCapture = scheduledDispatchCapture();
      if (!prepareCapture) throw new Error("capture_unavailable");
      const fixtureUrl = "https://phase2e.invalid/" + args.rows.primary;
      const fetcher: Fetcher = async () => ({
        ok: true,
        posts: [args.rows.primary, args.rows.duplicate, args.rows.failed].map((id) => ({
          id,
          url: fixtureUrl,
          text: syntheticText,
        })),
      });
      const report = await collectSource(
        {
          id: args.runId,
          platform: "RSS",
          name: "Synthetic fixture",
          handle: "phase2e",
          domain: "Air",
          notes: "",
        },
        fetcher,
        dispatches,
        { collectorEnvironment: "server", prepareCapture },
      ).finally(finishRelay);
      stopUnless(
        report.stored + report.duplicates === 3 && dispatches.busy,
        "optimistic_capture_not_observed",
      );
      await dispatches.flush();
      const persisted = await store.loadByIds("dispatches", [primaryId, duplicateId, failedId]);
      stopUnless(
        queued === 3 &&
          successful === 2 &&
          failed === 1 &&
          persisted.length === 2 &&
          persisted.some(({ doc }) => doc.id === primaryId && !!doc.text && !!doc.capture) &&
          persisted.some(({ doc }) => doc.id === duplicateId && !doc.text && !!doc.capture),
        "unexpected_capture_persistence",
      );
      return {
        defaultOff: true,
        optimistic: 3,
        queued,
        successful,
        failed,
        revisions: persisted.map(({ rev }) => rev),
      };
    }

    if (args.stage === "process" || args.stage === "reanalyse") {
      const row = dispatches.list().find(({ id }) => id === primaryId);
      stopUnless(
        args.stage === "process"
          ? row?.status === "pending" && candidateRows.length === 0
          : row?.status === "processed" && candidateRows.length === 2,
        "unexpected_processing_stage",
      );
      if (args.stage === "reanalyse") {
        dispatches.update(primaryId, { status: "pending", reanalyze: true });
        await dispatches.flush();
      }
      process.env["DISPATCH_CLAIM_LINEAGE"] = "on";
      const tier = extractor(args.rows.system, args.rows.otherSystem);
      const summary = await processPending(
        dispatches,
        {
          drones,
          candidates,
          tier1: tier,
          tier2: { ...tier, tier: 2 },
          heuristic: tier,
          autoMergeThreshold: 0.85,
          autoPromoteThreshold: 0.9,
          autoDiscardThreshold: 0.4,
          escalationThreshold: 0.6,
        },
        1,
        { claimLineage: dispatchClaimLineageEnabled(), deadline: Date.now() + 15_000 },
      );
      await Promise.all([dispatches.flush(), candidates.flush(), drones.flush()]);
      const confirmed = (await store.loadByIds("dispatches", [primaryId]))[0];
      const confirmedCandidates = (await store.load("candidates")) ?? [];
      stopUnless(
        summary.processed === 1 &&
          confirmed?.doc.processingLineage?.mode ===
            (args.stage === "process" ? "initial" : "reanalysis") &&
          confirmed.doc.processingLineage.outputs.length === 2 &&
          confirmedCandidates.length >= 2 &&
          confirmedCandidates.length <= 4 &&
          (await store.load("drones"))?.length === 2,
        "unexpected_processing_persistence",
      );
    } else if (args.stage === "move") {
      const source = drones.get(args.rows.system);
      const target = drones.list().find(({ id }) => id !== args.rows.system);
      const claim = source?.specs.find(({ key }) => key === spec.key)?.claims[0];
      if (!source || !target || !claim?.processingLineage || claim.review)
        throw new Error("move_source_unavailable");
      const now = new Date().toISOString();
      const moved = moveClaimToSystem(source, target, spec.key, claim, specTwo.key, "7 m", now);
      if (!moved) throw new Error("move_unavailable");
      const authored = addAnalystClaim(moved.target, specTwo.key, "8 m", now);
      if (!authored) throw new Error("analyst_claim_unavailable");
      drones.upsert(moved.source);
      drones.upsert(authored);
      // Record the simulated analyst's review of the original candidate, so the real reanalysis
      // path retains this one older decision while replacing the other automatic occurrence.
      const reviewedId = claim.processingLineage.candidateId;
      if (args.reviewCandidateForReanalysis) {
        if (!candidates.list().some(({ id }) => id === reviewedId))
          throw new Error("reviewed_candidate_unavailable");
        candidates.update(reviewedId, { resolvedBy: "analyst" });
      }
      await Promise.all([drones.flush(), candidates.flush()]);
      if (args.reviewCandidateForReanalysis) {
        const reviewed = (await store.loadByIds("candidates", [reviewedId]))[0];
        stopUnless(reviewed?.doc.resolvedBy === "analyst", "candidate_review_not_persisted");
      }
      const updated = await store.loadByIds("drones", [source.id, target.id]);
      stopUnless(
        updated.length === 2 &&
          updated.some(
            ({ doc }) =>
              doc.id === target.id &&
              doc.specs.some(
                ({ claims }) =>
                  claims.some((item) => item.movedFromMoveId) &&
                  claims.some(
                    (item) => item.extractionEngine === "analyst" && !item.movedFromMoveId,
                  ),
              ),
          ),
        "move_not_persisted",
      );
    } else {
      const current = dispatches.list().find(({ id }) => id === primaryId)?.processingLineage;
      const stale = candidateRows.find(
        ({ doc }) =>
          doc.processingLineage && doc.processingLineage.attemptId !== current?.attemptId,
      );
      if (current?.mode !== "reanalysis" || !stale) throw new Error("stale_candidate_unavailable");
      await store.remove("candidates", stale.doc.id);
      if ((await store.loadByIds("candidates", [stale.doc.id])).length)
        throw new Error("candidate_still_present");
    }

    // Only the private operator channel receives row selectors. Article text and provider output
    // are never copied. Independent SQL reads must still confirm all declarations and revisions.
    const persisted = (await store.load("drones")) ?? [];
    const current = (await store.loadByIds("dispatches", [primaryId]))[0];
    const latest = (await store.load("candidates")) ?? [];
    return {
      stage: args.stage,
      dispatchId: primaryId,
      dispatchRevision: current?.rev,
      attemptId: current?.doc.processingLineage?.attemptId,
      processingExecution: "unavailable",
      candidates: latest.map(({ doc, rev }) => ({
        candidateId: doc.id,
        revision: rev,
        status: doc.status,
        attemptId: doc.processingLineage?.attemptId,
      })),
      occurrences: persisted.flatMap(({ doc, rev }) =>
        doc.specs.flatMap(({ key, claims }) =>
          claims.map((item) => ({
            droneId: doc.id,
            specKey: key,
            claimId: item.id,
            revision: rev,
            candidateId: item.processingLineage?.candidateId,
            moved: Boolean(item.review?.movedToDroneId),
            filed: Boolean(item.movedFromMoveId),
            authored: item.extractionEngine === "analyst" && !item.movedFromMoveId,
          })),
        ),
      ),
    };
  } finally {
    await client.end({ timeout: 1 });
  }
}

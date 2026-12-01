import { describe, expect, it } from "vitest";
import { assessAuditReadiness } from "@/entities/provenance/readiness-assessment";
import { maxEvidenceBytes, sha256 } from "@/entities/provenance/contract";
import {
  operatorChecks,
  type InputKind,
  type LocalRead,
} from "@/entities/provenance/readiness-contract";
import {
  dispatchDatasetDigest,
  type DispatchRowObservationV1,
} from "@/entities/dispatch/capture-evidence";
import {
  connectDispatchObserver,
  observeDispatchRow,
} from "@/shared/infra/postgres/dispatch-capture-observer.server";
import { fixtureEvidence, fixtureId, receiptFor, replicaId } from "./fixtures/dispatch-capture";
import {
  candidateId,
  fakeDatabase,
  now,
  observe,
  rows,
  scope,
  selection,
} from "./fixtures/claim-lineage";
import {
  afterRestart,
  auditBundle,
  bytesOf,
  recordFile,
  releaseRecords,
} from "./fixtures/audit-readiness";

type Bundle = ReturnType<typeof auditBundle>;
type Edit = Parameters<typeof auditBundle>[3];
type Supply = Parameters<typeof auditBundle>[2];

function report(bundle: Bundle, override?: (digest: string) => LocalRead | undefined) {
  const evaluationReference = bundle.save(bundle.manifest);
  const assessment = assessAuditReadiness(evaluationReference, (digest) => {
    const bytes = bundle.files.get(digest);
    return override?.(digest) ?? (bytes ? { bytes } : { readError: "missing" });
  });
  if (!("checks" in assessment) || !assessment.checks) throw new Error("Missing audit report");
  return assessment;
}

async function prepare(edit?: Edit, more: Supply = []) {
  const row = await observeDispatchRow(
    fakeDatabase(rows).db,
    { ...scope, dispatchId: selection.dispatchId },
    now,
  );
  const lineage = await observe();
  return auditBundle(scope.receipt, [lineage], [recordFile("row", row), ...more], edit);
}

const get = (assessment: ReturnType<typeof report>, predicate: string) =>
  assessment.checks.find((row) => row.predicate === predicate);
const activateTrialPolicy: Edit = (manifest) => {
  manifest.mode = "operator_trial_candidate";
  for (const file of manifest.evidence) file.source = "operator_retained";
  for (const key of operatorChecks) manifest.preflight[key] = "operator_reviewed";
};

describe("offline audit readiness policy", () => {
  it("counts required predicates and excludes unsupported processing execution and historical checks", async () => {
    const fixture = report(await prepare());
    expect(fixture.coverage.corroborated).toBe(fixture.coverage.required);
    expect(fixture.readiness).toBe("not_ready");
    expect(fixture.reasons).toContain("synthetic_rehearsal_cannot_grant_trial_readiness");
    expect(fixture.retainedCoverage).toBe("partial");
    expect(get(fixture, "capture_execution_binding")?.state).toBe("corroborated");
    expect(get(fixture, "processing_execution_binding")).toMatchObject({
      state: "unavailable",
      requirement: "unsupported",
      evidence: [],
    });
    expect(get(fixture, "historical_d5_e2_and_pre_enrollment_records")?.state).toBe("unavailable");

    // Exercise the decision rule with hypothetical labels. These remain fixture bytes.
    const hypothetical = await prepare(activateTrialPolicy);
    expect(report(hypothetical).readiness).toBe("ready_for_separately_authorized_trial");
    hypothetical.manifest.evidence[0]!.source = "pure_fixture";
    expect(report(hypothetical).readiness).toBe("not_ready");
  });

  it.each<InputKind>([
    "build",
    "deployment",
    "receipt",
    "row",
    "lineage",
    "release_policy",
    "capture_policy",
    "lineage_policy",
  ])("blocks substituted %s bytes even at a valid digest-derived locator", async (kind) => {
    const fixture = await prepare(activateTrialPolicy);
    const digest =
      fixture.manifest.evidence.find((item) => item.kind === kind)?.digest ??
      fixture.manifest.policies[kind as keyof typeof fixture.manifest.policies];
    const result = report(fixture, (expected) =>
      expected === digest
        ? { bytes: bytesOf({ secret: "postgres://private:password@host/secret" }) }
        : undefined,
    );
    expect(result.readiness).toBe("not_ready");
    expect(
      [...result.evidence, ...result.policyFiles].find((item) => item.expectedDigest === digest)
        ?.disposition,
    ).toBe("digest_mismatch");
    expect(JSON.stringify(result)).not.toContain("password");
  });

  it.each(["build", "deployment", "receipt", "row", "lineage"] as const)(
    "reports revoked %s as excluded and refuses to substitute its declaration",
    async (kind) => {
      const fixture = await prepare((manifest, policies) => {
        activateTrialPolicy(manifest, policies);
        const { digest } = manifest.evidence.find((file) => file.kind === kind)!;
        if (kind === "build" || kind === "deployment")
          policies.release.revoked = {
            digests: [digest],
            observations: [],
            executionObservationIds: [],
          };
        else if (kind === "lineage") policies.lineage.revokedDigests = [digest];
        else policies.capture.revokedDigests = [digest];
      });
      const result = report(fixture);
      expect(result.readiness).toBe("not_ready");
      expect(
        result.evidence.some((file) => file.kind === kind && file.disposition === "revoked"),
      ).toBe(true);
    },
  );

  it("keeps pinned sibling conflicts even when a caller omits one from the manifest", async () => {
    const lineage = await observe();
    const wrongDataset = recordFile("lineage", { ...lineage, datasetId: fixtureId(9001) });
    const fixture = await prepare(activateTrialPolicy, [wrongDataset]);
    const conflict = report(fixture);
    expect(get(conflict, "lineage_snapshot_scope")?.state).toBe("conflicting");
    expect(get(conflict, "candidate_dispatch_linkage")?.state).toBe("conflicting");
    fixture.manifest.evidence = fixture.manifest.evidence.filter(
      ({ digest }) => digest !== sha256(wrongDataset.bytes),
    );
    const omitted = report(fixture);
    expect(omitted.omittedActivePins).toEqual([
      { kind: "lineage", digest: sha256(wrongDataset.bytes) },
    ]);
    expect(omitted.readiness).toBe("not_ready");
  });

  it("reports selected build, deployment, capture and row contradictions independent of input order", async () => {
    const { built, before } = releaseRecords();
    const row = await observeDispatchRow(
      fakeDatabase(rows).db,
      { ...scope, dispatchId: selection.dispatchId },
      now,
    );
    const changed = [
      recordFile("build", {
        ...built,
        context: { ...built.context, digest: sha256("other archive") },
      }),
      recordFile("deployment", { ...before, intent: { ...before.intent, artifact: null } }),
      fixtureEvidence(
        "receipt",
        receiptFor({ ...scope.receipt.event, attemptId: fixtureId(8888) }),
      ),
      recordFile("row", { ...row, receiptDigest: sha256("wrong receipt") }),
    ];
    const fixture = await prepare(activateTrialPolicy, changed);
    const left = report(fixture);
    expect(get(left, "build_record_integrity")?.state).toBe("conflicting");
    expect(get(left, "deployment_intent_match")?.state).toBe("conflicting");
    expect(get(left, "capture_event_observed")?.state).toBe("conflicting");
    expect(get(left, "capture_row_scope")?.state).toBe("invalid");
    fixture.manifest.evidence.reverse();
    const right = report(fixture);
    expect(right.evaluationReference).not.toBe(left.evaluationReference);
    expect(right.evidence).toEqual(left.evidence);
    expect(right.checks.filter(({ subject }) => subject !== "operator_preflight")).toEqual(
      left.checks.filter(({ subject }) => subject !== "operator_preflight"),
    );
    expect(right.readiness).toBe(left.readiness);
    fixture.manifest.evidence.push({ ...fixture.manifest.evidence[0]! });
    expect(report(fixture).evidence).toEqual(left.evidence);
    fixture.manifest.evidence.at(-1)!.source = "pure_fixture";
    const digest = fixture.save(fixture.manifest);
    expect(
      assessAuditReadiness(digest, () => ({ bytes: fixture.files.get(digest)! })).readiness,
    ).toBe("not_ready");
  });

  it("isolates unrelated valid conflicting attempts and an unrelated candidate dataset mismatch", async () => {
    const { built } = releaseRecords();
    const unrelated = {
      ...built,
      attemptId: fixtureId(9002),
      artifact: { ...built.artifact, id: sha256("unrelated image") },
      result: { ...built.result, id: sha256("unrelated image") },
    };
    const lineage = await observe();
    const foreign = { ...lineage, candidateId: fixtureId(9003), datasetId: fixtureId(9004) };
    const result = report(
      await prepare(activateTrialPolicy, [
        recordFile("build", unrelated),
        recordFile("build", {
          ...unrelated,
          context: { ...unrelated.context, digest: sha256("unrelated contradictory archive") },
        }),
        recordFile("lineage", foreign),
      ]),
    );
    expect(result.readiness).toBe("ready_for_separately_authorized_trial");
    expect(result.evidence.some((file) => "conflicts" in file && file.conflicts.length)).toBe(true);
    expect(result.evidence.some((file) => file.disposition === "dataset_binding_mismatch")).toBe(
      true,
    );
  });

  it("does not trust an unpinned well-formed file or self-reported summary", async () => {
    const fixture = await prepare((manifest, policies) => {
      activateTrialPolicy(manifest, policies);
      policies.lineage.pins = [];
    });
    const result = report(fixture);
    expect(result.evidence.find(({ kind }) => kind === "lineage")?.disposition).toBe("unpinned");
    expect(get(result, "candidate_dispatch_linkage")?.state).toBe("unavailable");
    expect(result.readiness).toBe("not_ready");
  });

  it.each([
    ["engineId", "other-docker-engine", "capture_enrollment"],
    ["containerId", replicaId, "capture_enrollment"],
    ["epochId", fixtureId(1111), "capture_enrollment"],
    ["datasetId", fixtureId(1112), "capture_row_scope"],
    ["datasetBinding", sha256("other dataset"), "capture_row_scope"],
    ["imageId", sha256("rolled back"), "capture_execution_binding"],
    ["generationId", sha256("different generation"), "capture_execution_binding"],
    ["enrolledAt", "2026-03-01T10:01:02.500Z", "capture_enrollment"],
    ["asOf", "2026-03-01T10:01:02.800Z", "capture_enrollment"],
  ] as const)("rejects a wrong scoped %s", async (field, wrong, predicate) => {
    const fixture = await prepare((manifest, policies) => {
      activateTrialPolicy(manifest, policies);
      manifest.scope[field] = wrong;
    });
    const result = report(fixture);
    expect(result.readiness).toBe("not_ready");
    expect(get(result, predicate)?.state).not.toBe("corroborated");
  });

  it("requires the continuous clock and exact observer role, TLS authority and immutable policy pin", async () => {
    const noClock = await prepare((manifest, policies) => {
      activateTrialPolicy(manifest, policies);
      for (const stream of policies.capture.enrollments[0]!.streams) delete stream.clock;
    });
    expect(get(report(noClock), "capture_execution_binding")?.state).toBe("unavailable");

    for (const field of ["role", "host"] as const) {
      const wrong = await prepare((manifest, policies) => {
        activateTrialPolicy(manifest, policies);
        const changed = { ...policies.capture.datasets[0]!, [field]: "untrusted.example.test" };
        policies.capture.datasets = [changed];
        manifest.scope.datasetBinding = dispatchDatasetDigest(changed);
      });
      expect(report(wrong).readiness).toBe("not_ready");
    }
    const { profile } = scope;
    expect(() =>
      connectDispatchObserver(profile, "postgres://wrong:private@db.example.test/fixture_db"),
    ).toThrow(/enrolled TLS endpoint/);
    expect(() =>
      connectDispatchObserver(
        profile,
        "postgres://fixture_readonly:private@wrong.example.test/fixture_db",
      ),
    ).toThrow(/enrolled TLS endpoint/);
  });

  it.each([undefined, replicaId])(
    "keeps the original capture bracket when a later rollback is seen on container %s",
    async (container) => {
      const rolledBack = recordFile("deployment", afterRestart(container));
      const result = report(await prepare(activateTrialPolicy, [rolledBack]));
      expect(result.readiness).toBe("ready_for_separately_authorized_trial");
      expect(get(result, "capture_execution_binding")?.state).toBe("corroborated");
      expect(get(result, "capture_execution_binding")?.evidence).not.toContain(
        sha256(rolledBack.bytes),
      );
      expect(get(result, "processing_execution_binding")).toMatchObject({
        state: "unavailable",
        evidence: [],
      });
    },
  );

  it("redacts extra producer fields even from a schema-compatible independently pinned build", async () => {
    const { built } = releaseRecords();
    const secret = "postgres://private-user:private-password@private-host/private-db";
    const sibling = recordFile("build", { ...built, secret });
    const result = report(await prepare(activateTrialPolicy, [sibling]));
    expect(
      result.evidence.find(({ digest }) => digest === sha256(sibling.bytes))?.disposition,
    ).toBe("admitted");
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it("keeps missing, delayed, previously successful and no-longer-observed rows distinct", async () => {
    const target = { ...scope, dispatchId: selection.dispatchId };
    const missing = await observeDispatchRow(
      fakeDatabase({ ...rows, dispatches: [] }).db,
      target,
      now,
    );
    const absent = (observedAt: string) => recordFile("row", { ...missing, observedAt });
    const winner = report(await prepare(activateTrialPolicy, [absent("2026-03-01T10:02:24.999Z")]));
    expect(get(winner, "capture_row_observed")).toMatchObject({
      state: "corroborated",
      reasons: expect.arrayContaining(["absent"]),
    });
    const later = report(await prepare(activateTrialPolicy, [absent("2026-03-01T10:02:26.000Z")]));
    expect(get(later, "capture_row_observed")?.state).toBe("unavailable");
    const truncated = await prepare();
    const receipt = { ...scope.receipt, excerptStatus: "truncated" as const };
    const lineage = await observe();
    const receiptDigest = sha256(fixtureEvidence("receipt", receipt).bytes);
    const rowsResult = await observeDispatchRow(
      fakeDatabase(rows).db,
      { ...target, receipt, receiptDigest },
      now,
    );
    const result = report(
      auditBundle(
        receipt,
        [{ ...lineage, receiptDigest }],
        [recordFile("row", rowsResult)],
        activateTrialPolicy,
      ),
    );
    expect(get(result, "capture_enrollment")?.reasons).toContain(
      "retained_excerpt_truncated_or_malformed",
    );
    expect(result.readiness).toBe("not_ready");
    truncated.manifest.evidence = truncated.manifest.evidence.filter(
      ({ kind }) => kind !== "receipt",
    );
    expect(get(report(truncated), "capture_event_observed")?.state).toBe("unavailable");
  });

  it("rejects partial, deleted or superseded candidate observations as current evidence", async () => {
    const lineage = await observe();
    const later = "2026-03-01T10:02:27.000Z";
    const deleted = { ...(await observe({ ...rows, candidates: [] })), observedAt: later };
    const partial = { ...lineage, observedAt: later, snapshot: { state: "read_timeout" } };
    for (const negative of [deleted, partial]) {
      const result = report(await prepare(activateTrialPolicy, [recordFile("lineage", negative)]));
      expect(result.readiness).toBe("not_ready");
      expect(get(result, "candidate_dispatch_linkage")?.state).toBe("unavailable");
    }
    const wrongAttempt = report(
      await prepare((manifest, policies) => {
        activateTrialPolicy(manifest, policies);
        manifest.scope.candidates[0]!.processingAttemptId = fixtureId(455);
      }),
    );
    expect(get(wrongAttempt, "processing_attempt_identity")?.state).toBe("conflicting");
    expect(wrongAttempt.scope.candidates[0]?.candidateId).toBe(candidateId);
  });

  it("reports a bounded read failure without exposing file or exception details", async () => {
    const fixture = await prepare();
    const pinned = fixture.manifest.evidence.find(({ kind }) => kind === "row")!;
    for (const state of ["unreadable", "unsafe_path", "not_regular"] as const) {
      const result = report(fixture, (digest) =>
        digest === pinned.digest ? { readError: state } : undefined,
      );
      expect(get(result, "complete_active_pin_inventory")?.state).toBe("invalid");
      expect(result.evidence.find(({ kind }) => kind === "row")?.disposition).toBe(state);
    }
    const oversize = report(fixture, (digest) =>
      digest === pinned.digest ? { bytes: Buffer.alloc(maxEvidenceBytes + 1) } : undefined,
    );
    expect(oversize.evidence.find(({ kind }) => kind === "row")?.disposition).toBe("too_large");
  });

  it("compares contradictory rows at the same revision even when one has no replayable text", async () => {
    const actual = await observeDispatchRow(
      fakeDatabase(rows).db,
      { ...scope, dispatchId: selection.dispatchId },
      now,
    );
    const different: DispatchRowObservationV1 = structuredClone(actual);
    if (different.row.state !== "found" || different.row.capture.state !== "present")
      throw new Error("Fixture row not found");
    different.row.capture.observedTextDigest = null;
    const result = report(await prepare(activateTrialPolicy, [recordFile("row", different)]));
    expect(get(result, "capture_row_scope")?.state).toBe("conflicting");
  });
});

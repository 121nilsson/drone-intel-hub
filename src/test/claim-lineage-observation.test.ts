import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dispatchSha256 } from "@/entities/dispatch/capture-projection";
import { assessClaimLineage } from "@/entities/dispatch/lineage-assessment";
import {
  addAnalystClaim,
  moveClaim,
  moveClaimToSystem,
  reviewClaim,
} from "@/entities/drone/claim-review";
import { observeClaimLineage } from "@/shared/infra/postgres/claim-lineage-observer.server";
import {
  captured,
  captureId,
  dataset,
  fixtureEvidence,
  fixtureId,
  observedAt,
  policyFor,
  rawDispatch,
  receiptFor,
} from "./fixtures/dispatch-capture";
import {
  assess,
  candidate,
  candidateId,
  captureFixture,
  claim,
  claimId,
  dispatch,
  drone,
  droneFixture,
  fakeDatabase,
  independentCapture,
  lineEvidence,
  linePolicy,
  now,
  observe,
  reportText,
  rows,
  scope,
  selection,
  spec,
  specTwo,
} from "./fixtures/claim-lineage";
// @ts-expect-error Native CLI publisher has no TypeScript declarations.
import { publishEvidence } from "../../scripts/lib/release-evidence.mjs";

type Assessed = Awaited<ReturnType<typeof assess>>;
const assessedCandidate = (result: Assessed) => result.candidates[0]!;
const link = (result: Assessed) => assessedCandidate(result).predicates.candidate_dispatch_linkage;
const claimLink = (result: Assessed, id = claimId) =>
  assessedCandidate(result).claims.find(({ claim }) => claim.claimId === id)?.predicates
    .claim_candidate_lineage;

describe("operator lineage observations", () => {
  it("observes exact rows and an occurrence in a bounded read-only repeatable snapshot", async () => {
    const mock = fakeDatabase(rows);
    const record = await observeClaimLineage(mock.db, { ...scope, selector: selection }, now);
    expect(mock.begin).toHaveBeenCalledWith(
      "isolation level repeatable read read only",
      expect.any(Function),
    );
    const reads = mock.statements.filter(({ sql }) =>
      /from public\.(?:dispatches|candidates|drones)/.test(sql),
    );
    expect(reads.map(({ args }) => args)).toEqual([
      [1024 * 1024, dispatch.id],
      [1024 * 1024, candidateId],
      [1024 * 1024, drone.id],
    ]);
    expect(
      reads.every(
        ({ sql }) =>
          /octet_length\(data::text\).+then data::text end as data_text/s.test(sql) &&
          /where id = \?$/.test(sql),
      ),
    ).toBe(true);
    expect(mock.statements.every(({ sql }) => /^(?:select|show)\b/.test(sql))).toBe(true);
    expect(
      mock.statements.some(({ sql }) => sql.includes("has_any_column_privilege('public.drones',")),
    ).toBe(true);
    expect(record.snapshot).toMatchObject({
      candidate: { revision: "3", bytesDigest: dispatchSha256(JSON.stringify(candidate)) },
      claim: { row: { revision: "4", bytesDigest: dispatchSha256(JSON.stringify(drone)) } },
    });
    const json = JSON.stringify(record);
    for (const privateValue of [
      dispatch.id,
      dispatch.url,
      dataset.role,
      drone.id,
      drone.summary,
      spec.evidence!,
      reportText,
    ])
      expect(json).not.toContain(privateValue);
    const result = await assess([record]);
    expect(result.capture.capture_lineage_anchor.state).toBe("corroborated");
    expect(assessedCandidate(result).predicates).toMatchObject({
      candidate_row_observed: { state: "corroborated" },
      candidate_dispatch_linkage: { state: "corroborated" },
      processing_execution_binding: { state: "unavailable" },
    });
    expect(claimLink(result)?.state).toBe("corroborated");
    expect(assessedCandidate(result).claims[0]?.predicates.claim_occurrence_observed.state).toBe(
      "corroborated",
    );
    expect(json).not.toContain(scope.receipt.stream.containerId);
    expect(candidate.processingLineage?.attemptId).not.toBe(scope.receipt.event.attemptId);
  });

  it.each([
    ["read_only_unconfirmed", { readOnly: "off" }],
    ["read_only_unconfirmed", { isolation: "read committed" }],
    ["dataset_mismatch", { clusterId: "7" }],
    ["role_can_write", { writeRole: true }],
  ] as const)("returns %s before selecting application rows", async (state, options) => {
    const mock = fakeDatabase(rows, options);
    const record = await observeClaimLineage(mock.db, { ...scope, selector: selection }, now);
    expect(record.snapshot).toEqual({ state });
    expect(mock.statements.some(({ sql }) => sql.includes("from public.dispatches"))).toBe(false);
    const result = await assess([record]);
    expect(link(result).state).toBe("unavailable");
  });

  it("rejects a wrong key before starting a transaction and redacts read errors", async () => {
    const mock = fakeDatabase(rows, {
      error: Object.assign(new Error(dispatch.url), { code: "57014" }),
    });
    await expect(
      observeClaimLineage(mock.db, {
        ...scope,
        selector: {
          ...selection,
          dispatchId: "private|different",
        },
      }),
    ).rejects.toThrow("selector does not match receipt");
    expect(mock.begin).not.toHaveBeenCalled();
    const record = await observeClaimLineage(mock.db, { ...scope, selector: selection }, now);
    expect(record.snapshot).toEqual({ state: "read_timeout" });
    expect(JSON.stringify(record)).not.toContain(dispatch.url);
  });

  it("retains receipt bytes by digest and refuses clobbering at an existing locator", async () => {
    const directory = mkdtempSync(join(tmpdir(), "lineage-receipt-"));
    try {
      const observed = await observe();
      const path = publishEvidence(directory, fixtureId(900), observed);
      const bytes = readFileSync(path);
      expect(path).toContain(dispatchSha256(bytes).replace("sha256:", "sha256-"));
      expect(readdirSync(directory)).toHaveLength(1);
      expect(bytes.includes(Buffer.from(dispatch.url))).toBe(false);
      writeFileSync(path, "existing operator evidence");
      try {
        publishEvidence(directory, fixtureId(901), observed);
      } catch {
        // A no-clobber publisher may reject a conflicting existing file.
      }
      expect(readFileSync(path, "utf8")).toBe("existing operator evidence");
      expect(readdirSync(directory)).toHaveLength(1);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("offline lineage admission and contradictory evidence", () => {
  it("requires independently pinned receipts, an independent dispatch observation, and dataset scope", async () => {
    const observed = await observe();
    const capture = await independentCapture();
    const evidence = lineEvidence(observed);
    const check = (
      entries = [evidence],
      policy: unknown = linePolicy(entries),
      captures = capture,
    ) => assessClaimLineage(captureId, captures, entries, policyFor(captures), policy);
    expect(check([evidence], null).candidates).toEqual([]);
    expect(check([evidence], linePolicy([])).evidence[0]?.disposition).toBe("operator_pin_missing");
    expect(
      check([evidence], linePolicy([evidence], [dispatchSha256(evidence.bytes)])).evidence[0]
        ?.disposition,
    ).toBe("revoked");
    expect(link(check([evidence], linePolicy([evidence]), capture.slice(0, 1))).state).toBe(
      "unavailable",
    );
    expect(
      check([lineEvidence({ ...observed, datasetId: fixtureId(600) })]).evidence[0]?.disposition,
    ).toBe("dataset_binding_mismatch");
    const wrongBinding = check([
      lineEvidence({ ...observed, datasetBinding: dispatchSha256("wrong dataset") }),
    ]);
    expect(link(wrongBinding).state).toBe("conflicting");
    expect(assessedCandidate(wrongBinding).observations).toEqual([]);
    expect(assessedCandidate(wrongBinding).predicates.candidate_row_observed.state).toBe(
      "unavailable",
    );
    const badEpoch = lineEvidence({ ...observed, epochId: fixtureId(601) });
    const bad = check([evidence, badEpoch]);
    expect(
      bad.evidence.some(({ disposition }) => disposition === "capture_reference_mismatch"),
    ).toBe(true);
    expect(link(bad).state).toBe("invalid");
    const unsupported = lineEvidence({ ...observed, schemaVersion: "lineage-unknown" });
    expect(link(check([evidence, unsupported])).state).toBe("invalid");
    expect(
      link(
        check(
          [evidence, unsupported],
          linePolicy([evidence, unsupported], [dispatchSha256(unsupported.bytes)]),
        ),
      ).state,
    ).toBe("corroborated");
    const tampered = { ...evidence, expectedDigest: dispatchSha256("not the exact evidence") };
    expect(check([tampered]).evidence[0]?.disposition).toBe("locator_digest_mismatch");
    const snapshot = observed.snapshot;
    if (snapshot.state !== "observed" || snapshot.dispatch.row.state !== "found")
      throw new Error("expected synthetic dispatch row");
    const unobservableMirror = lineEvidence({
      ...observed,
      snapshot: {
        ...snapshot,
        dispatch: {
          ...snapshot.dispatch,
          row: { ...snapshot.dispatch.row, mirror: "unavailable" },
        },
      },
    });
    expect(link(check([evidence, unobservableMirror])).state).toBe("invalid");
  });

  it.each(["datasetId", "datasetBinding"] as const)(
    "keeps a pinned %s contradiction adverse even with a corroborating sibling",
    async (field) => {
      const observed = await observe();
      const wrong = {
        ...observed,
        [field]:
          field === "datasetId" ? fixtureId(602) : dispatchSha256("different dataset profile"),
      };
      const result = await assess([observed, wrong]);
      expect(link(result)).toEqual({ state: "conflicting", reasons: ["dataset_binding_mismatch"] });
      expect(claimLink(result)).toEqual(link(result));
      expect(assessedCandidate(result).predicates.candidate_row_observed.state).toBe(
        "corroborated",
      );
      expect(assessedCandidate(result).adverseEvidence).toEqual([
        {
          digest: dispatchSha256(lineEvidence(wrong).bytes),
          reason: "dataset_binding_mismatch",
        },
      ]);
      expect(assessedCandidate(result).observations).toHaveLength(1);
      expect(result).toEqual(await assess([wrong, observed, observed, wrong]));
    },
  );

  it("isolates rejected observations by capture and candidate", async () => {
    const observed = await observe();
    const otherCandidateId = fixtureId(603);
    const otherCandidate = await observe(rows, {
      ...selection,
      candidateId: otherCandidateId,
      claim: undefined,
    });
    const result = await assess([
      observed,
      { ...observed, captureId: fixtureId(604), datasetId: fixtureId(602) },
      { ...otherCandidate, datasetId: fixtureId(602) },
      { ...otherCandidate, rowRef: dispatchSha256("different row") },
    ]);
    expect(link(result).state).toBe("corroborated");
    expect(claimLink(result)?.state).toBe("corroborated");
    expect(result.evidence.some(({ disposition }) => disposition === "unrelated_capture")).toBe(
      true,
    );
    expect(
      result.candidates.find(({ candidateId }) => candidateId === otherCandidateId)?.predicates
        .candidate_dispatch_linkage,
    ).toEqual({
      state: "conflicting",
      reasons: ["capture_reference_mismatch", "dataset_binding_mismatch"],
    });
  });

  it("retains revoked, unpinned and missing evidence for audit without treating it as a conflict", async () => {
    const observed = await observe();
    const capture = await independentCapture();
    const good = lineEvidence(observed);
    const wrong = lineEvidence({ ...observed, datasetId: fixtureId(602) });
    const revoked = dispatchSha256(wrong.bytes);
    const missingLocator = dispatchSha256("missing observation file");
    const missingReceipt = lineEvidence({
      ...observed,
      datasetId: fixtureId(602),
      receiptDigest: dispatchSha256("missing capture receipt"),
    });
    const policy = linePolicy([good, wrong, missingReceipt], [revoked]);
    policy.pins.push(missingLocator);
    const result = assessClaimLineage(
      captureId,
      capture,
      [good, wrong, missingReceipt, { expectedDigest: missingLocator, readError: "missing" }],
      policyFor(capture),
      policy,
    );
    expect(link(result).state).toBe("corroborated");
    expect(claimLink(result)?.state).toBe("corroborated");
    expect(result.evidence.map(({ disposition }) => disposition).sort()).toEqual([
      "admitted",
      "missing",
      "receipt_unavailable",
      "revoked",
    ]);
    const unpinned = assessClaimLineage(
      captureId,
      capture,
      [good, wrong],
      policyFor(capture),
      linePolicy([good]),
    );
    expect(link(unpinned).state).toBe("corroborated");
    expect(
      unpinned.evidence.some(({ disposition }) => disposition === "operator_pin_missing"),
    ).toBe(true);
  });

  it("distinguishes a reference to an admitted receipt for another capture from an unavailable receipt", async () => {
    const observed = await observe();
    const capture = await independentCapture();
    const otherReceipt = fixtureEvidence(
      "receipt",
      receiptFor(captured(rawDispatch, fixtureId(605)).event),
    );
    const otherDigest = dispatchSha256(otherReceipt.bytes);
    const inputs = [
      lineEvidence(observed),
      lineEvidence({ ...observed, receiptDigest: otherDigest }),
    ];
    const captures = [...capture, otherReceipt];
    const result = assessClaimLineage(
      captureId,
      captures,
      inputs,
      policyFor(captures),
      linePolicy(inputs),
    );
    expect(link(result)).toEqual({ state: "invalid", reasons: ["capture_reference_mismatch"] });
    expect(claimLink(result)).toEqual(link(result));
    const revoked = assessClaimLineage(
      captureId,
      captures,
      inputs,
      { ...policyFor(captures), revokedDigests: [otherDigest] },
      linePolicy(inputs),
    );
    expect(link(revoked).state).toBe("corroborated");
    expect(revoked.evidence.some(({ disposition }) => disposition === "receipt_unavailable")).toBe(
      true,
    );
  });

  it("keeps pinned sibling conflicts even when a sibling selected no claim", async () => {
    const good = await observe();
    const bad = await observe(
      {
        ...rows,
        candidates: [
          {
            doc: { ...candidate, raw: "different application input" },
            rev: 3,
          },
        ],
      },
      { ...selection, claim: undefined },
    );
    const result = await assess([good, bad]);
    expect(result).toEqual(await assess([bad, good, good, bad]));
    expect(assessedCandidate(result).predicates.candidate_row_observed.state).toBe("conflicting");
    expect(link(result).state).toBe("conflicting");
    expect(claimLink(result)?.state).toBe("conflicting");
  });

  it("classifies missing, delayed, deleted and partial rows without persistence inference", async () => {
    const unavailable = await observe({ ...rows, candidates: [] });
    const oversized = await observe({
      ...rows,
      candidates: [{ doc: candidate, rev: 3, omitBody: true }],
      drones: [{ doc: drone, rev: 4, omitBody: true }],
    });
    const good = await observe();
    const missing = await assess([unavailable, oversized]);
    expect(assessedCandidate(missing).predicates.candidate_row_observed.state).toBe("unavailable");
    expect(claimLink(missing)?.state).toBe("unavailable");
    const delayed = await assess([unavailable, good]);
    expect(link(delayed).state).toBe("corroborated");
    expect(link(delayed).reasons).toContain("candidate_absent_in_snapshot");
    expect(assessedCandidate(delayed).observations).toHaveLength(2);
  });

  it("rejects join keys alone, forged candidate bytes, and changed claims even at a new revision", async () => {
    const bareCandidate = { ...candidate };
    const bareClaim = { ...claim };
    delete bareCandidate.processingLineage;
    delete bareClaim.processingLineage;
    const bare = {
      ...rows,
      candidates: [{ doc: bareCandidate, rev: 4 }],
      drones: [{ doc: { ...drone, specs: [{ ...drone.specs[0]!, claims: [bareClaim] }] }, rev: 5 }],
    };
    expect(link(await assess([await observe(bare)])).state).toBe("declared");
    expect(claimLink(await assess([await observe(bare)]))?.state).toBe("declared");
    const forged = await observe({
      ...rows,
      candidates: [{ doc: { ...candidate, raw: "forged" }, rev: 4 }],
    });
    expect(link(await assess([forged])).state).toBe("conflicting");
    for (const mutation of [{ value: 999 }, { evidence: "altered" }]) {
      const modified = await observe({
        ...rows,
        drones: [
          {
            doc: {
              ...drone,
              specs: [{ ...drone.specs[0]!, claims: [{ ...claim, ...mutation }] }],
            },
            rev: 5,
          },
        ],
      });
      expect(claimLink(await assess([await observe(), modified]))?.state).toBe("conflicting");
    }
  });

  it("allows a UUID reused under a different spec but refuses ambiguity or placement changes", async () => {
    const dup = await observe({
      ...rows,
      drones: [
        {
          doc: {
            ...drone,
            specs: [{ ...drone.specs[0]!, claims: [claim, claim] }],
          },
          rev: 5,
        },
      ],
    });
    expect(claimLink(await assess([await observe(), dup]))?.state).toBe("conflicting");
    const otherScope = await observe({
      ...rows,
      drones: [
        {
          doc: {
            ...drone,
            specs: [drone.specs[0]!, { ...drone.specs[1]!, claims: [claim] }],
          },
          rev: 5,
        },
      ],
    });
    expect(claimLink(await assess([otherScope]))?.state).toBe("corroborated");
    const wrongSpec = await observe(
      {
        ...rows,
        drones: [
          {
            doc: {
              ...drone,
              specs: [{ ...drone.specs[0]!, key: "shifted" }],
            },
            rev: 5,
          },
        ],
      },
      { ...selection, claim: { ...selection.claim!, specKey: "shifted" } },
    );
    expect(claimLink(await assess([wrongSpec]))?.state).toBe("conflicting");
    const withoutId = { ...claim };
    delete withoutId.id;
    const noId = await observe(
      {
        ...rows,
        drones: [
          {
            doc: {
              ...drone,
              specs: [{ ...drone.specs[0]!, claims: [withoutId] }],
            },
            rev: 5,
          },
        ],
      },
      { ...selection, claim: { ...selection.claim!, claimId: null } },
    );
    const assessed = assessedCandidate(await assess([noId])).claims[0]!;
    expect(assessed.predicates.claim_occurrence_observed.state).toBe("corroborated");
    expect(assessed.predicates.claim_candidate_lineage.reasons).toContain("claim_uuid_unavailable");
    const movedDrone = { ...drone, id: "different-drone" };
    const shifted = await observe(
      { ...rows, drones: [{ doc: movedDrone, rev: 5 }] },
      { ...selection, claim: { ...selection.claim!, droneId: movedDrone.id } },
    );
    expect(claimLink(await assess([shifted]))?.state).toBe("conflicting");
    const copiedId = fixtureId(660);
    const copied = await observe(
      {
        ...rows,
        drones: [
          {
            doc: {
              ...drone,
              specs: [{ ...drone.specs[0]!, claims: [claim, { ...claim, id: copiedId }] }],
            },
            rev: 5,
          },
        ],
      },
      { ...selection, claim: { ...selection.claim!, claimId: copiedId } },
    );
    expect(claimLink(await assess([copied]), copiedId)?.state).toBe("conflicting");
  });

  it("keeps a historical same-ID claim outside capture enrollment", async () => {
    const historic = {
      ...rows,
      dispatches: [
        {
          doc: {
            ...rawDispatch,
            text: reportText,
            status: "processed" as const,
            candidateIds: [candidateId],
          },
          rev: 12,
        },
      ],
    };
    const result = await assess([await observe(historic)], historic);
    expect(result.capture.capture_lineage_anchor.state).toBe("unavailable");
    expect(claimLink(result)?.state).not.toBe("corroborated");
  });
});

describe("analyst move occurrences", () => {
  const at = observedAt;
  it.each([false, true])(
    "distinguishes the rejected original and refiled copy, cross-system=%s",
    async (cross) => {
      const target = {
        ...droneFixture("private-swift", "Fixture Swift"),
        specs: [drone.specs[1]!],
      };
      const result = cross
        ? moveClaimToSystem(drone, target, spec.key, claim, specTwo.key, "7 m", at)
        : { source: moveClaim(drone, spec.key, claim, specTwo.key, "7 m", at)!, target: null };
      const from = result!.source;
      const into = result!.target ?? from;
      const copy = into.specs.find(({ key }) => key === specTwo.key)!.claims[0]!;
      const movedRows = {
        ...rows,
        drones: [{ doc: from, rev: 6 }, ...(cross ? [{ doc: into, rev: 2 }] : [])],
      };
      const keys = {
        ...selection,
        movePeer: { droneId: into.id, specKey: specTwo.key, claimId: copy.id! },
      };
      const mock = fakeDatabase(movedRows);
      const observed = await observeClaimLineage(mock.db, { ...scope, selector: keys }, now);
      expect(mock.statements.filter(({ sql }) => sql.includes("from public.drones"))).toHaveLength(
        cross ? 2 : 1,
      );
      const report = await assess([observed]);
      expect(claimLink(report)?.state).toBe("corroborated");
      expect(claimLink(report, copy.id)?.state).toBe("declared");
      expect(copy.processingLineage).toBeUndefined();
      expect(
        assessedCandidate(report)
          .claims.map(({ kinds }) => kinds[0])
          .sort(),
      ).toEqual(["analyst_filed", "original_misfiled"]);
      expect(assessedCandidate(report).moves[0]?.analyst_move_relationship.reasons).toContain(
        cross ? "cross_system_move_observed" : "same_system_move_observed",
      );
      const undone = reviewClaim(from, spec.key, claim, null)!;
      const partial = {
        ...movedRows,
        drones: [{ doc: undone, rev: 7 }, ...movedRows.drones.slice(1)],
      };
      const reread = await assess([await observe(partial, keys)]);
      expect(assessedCandidate(reread).moves[0]?.analyst_move_relationship.state).toBe(
        "unavailable",
      );
    },
  );

  it("observes analyst-authored claims without converting authoring into extraction", async () => {
    const updated = addAnalystClaim(drone, specTwo.key, "2 m", at)!;
    const authored = updated.specs[1]!.claims[0]!;
    expect(authored.sourceId).toBeUndefined();
    const result = await assess([
      await observe(
        { ...rows, drones: [{ doc: updated, rev: 6 }] },
        { ...selection, claim: { droneId: drone.id, specKey: specTwo.key, claimId: authored.id! } },
      ),
    ]);
    const occurrence = assessedCandidate(result).claims[0]!;
    expect(occurrence.kinds).toEqual(["analyst_authored"]);
    expect(occurrence.predicates.claim_occurrence_observed.state).toBe("corroborated");
    expect(occurrence.predicates.claim_candidate_lineage.state).toBe("unavailable");
  });

  it("rejects two filed UUIDs claiming the same source, destination and move time", async () => {
    const first = moveClaim(drone, spec.key, claim, specTwo.key, "7 m", at)!;
    const filed = first.specs[1]!.claims[0]!;
    // Model an already-corrupted document without relying on the catalog to create it.
    const twice = {
      ...first,
      specs: [
        first.specs[0]!,
        { ...first.specs[1]!, claims: [filed, { ...filed, id: fixtureId(710), value: 8 }] },
      ],
    };
    const receipts = await Promise.all(
      twice.specs[1]!.claims.map((filed) =>
        observe(
          { ...rows, drones: [{ doc: twice, rev: 8 }] },
          {
            ...selection,
            movePeer: { droneId: drone.id, specKey: specTwo.key, claimId: filed.id! },
          },
        ),
      ),
    );
    const result = await assess(receipts);
    expect(
      assessedCandidate(result).moves.map(
        ({ analyst_move_relationship }) => analyst_move_relationship.state,
      ),
    ).toEqual(["conflicting", "conflicting"]);
  });

  it("leaves a restored review unavailable for move reconciliation when it names the old occurrence", async () => {
    const movedDrone = moveClaim(drone, spec.key, claim, specTwo.key, "7 m", at)!;
    const original = movedDrone.specs[0]!.claims[0]!;
    const filed = movedDrone.specs[1]!.claims[0]!;
    const replacementId = fixtureId(709);
    const replacement = {
      ...original,
      id: replacementId,
      processingLineage: { ...original.processingLineage!, claimId: replacementId },
    };
    const restored = {
      ...movedDrone,
      specs: [{ ...movedDrone.specs[0]!, claims: [replacement] }, movedDrone.specs[1]!],
    };
    const result = await assess([
      await observe(
        { ...rows, drones: [{ doc: restored, rev: 7 }] },
        {
          ...selection,
          claim: { ...selection.claim!, claimId: replacementId },
          movePeer: { droneId: drone.id, specKey: specTwo.key, claimId: filed.id! },
        },
      ),
    ]);
    expect(claimLink(result, replacementId)?.state).toBe("corroborated");
    expect(assessedCandidate(result).moves[0]?.analyst_move_relationship).toMatchObject({
      state: "unavailable",
      reasons: ["move_review_refers_to_previous_occurrence"],
    });
  });

  it("fails closed when the current snapshot lost its captured dispatch", async () => {
    const current = await observe({
      ...rows,
      dispatches: [
        {
          doc: {
            ...dispatch,
            capture: { ...captureFixture.dispatch.capture, captureId: fixtureId(700) },
          },
          rev: 15,
        },
      ],
    });
    const result = await assess([await observe(), current]);
    expect(result.capture.capture_lineage_anchor.state).toBe("conflicting");
    expect(claimLink(result)?.state).toBe("conflicting");
  });
});

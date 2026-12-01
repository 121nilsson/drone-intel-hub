import { lookup } from "node:dns/promises";
import { z } from "zod";
import {
  admitCaptureEvidence,
  assessDispatchCapture,
} from "../../src/entities/dispatch/capture-assessment.ts";
import { dispatchCapturePolicy } from "../../src/entities/dispatch/capture-evidence.ts";
import { lineageSelector } from "../../src/entities/dispatch/lineage-observation.ts";
import {
  checkDispatchObserverScope,
  connectDispatchObserver,
  observeDispatchRow,
} from "../../src/shared/infra/postgres/dispatch-capture-observer.server.ts";
import { observeClaimLineage } from "../../src/shared/infra/postgres/claim-lineage-observer.server.ts";
import { assertObserverUrl, stopUnless, uuid } from "./isolation.mjs";
import { publishRecord, readPin } from "./evidence.mjs";

export function datasetProfile(proof, names) {
  return {
    id: proof.datasetId,
    clusterId: proof.database.clusterId,
    host: names.host,
    port: 5432,
    database: names.database,
    role: proof.database.observerRole,
  };
}

export async function connectIsolatedObserver(proof, names, url, trust) {
  assertObserverUrl(url, proof, names);
  // Require the dedicated /etc/hosts mapping to resolve exclusively to the address
  // inspected on the owned internal Docker bridge. The TLS leaf is also independently pinned.
  let timer;
  try {
    const addresses = await Promise.race([
      lookup(names.host, { all: true }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("database_resolution_timeout")), 3000);
      }),
    ]);
    stopUnless(
      addresses.length === 1 && addresses[0].address === proof.database.ip,
      "database_endpoint_mismatch",
    );
  } finally {
    clearTimeout(timer);
  }
  return connectDispatchObserver(datasetProfile(proof, names), url, trust);
}

export async function verifyObserver(db, profile) {
  const restriction = await db.begin("read only", (tx) =>
    checkDispatchObserverScope(tx, profile, "180006"),
  );
  stopUnless(restriction === null, "observer_tls_dataset_or_role_unconfirmed");
}

export function admitScopedReceipt(bytes, expectedDigest, policy, proof, appId) {
  const entry = admitCaptureEvidence({ kind: "receipt", bytes, expectedDigest }, policy);
  const event = entry.receipt?.event;
  const stream = entry.receipt?.stream;
  stopUnless(
    event?.epochId === proof.epochId &&
      stream?.engineId === proof.docker.engineId &&
      stream.containerId === appId,
    "receipt_not_pinned_to_fixture_stream",
  );
  return entry.receipt;
}

export async function observeRows({
  db,
  proof,
  names,
  appId,
  directory,
  policyBytes,
  receiptPin,
  rowPin,
  selectorInput,
  rows,
}) {
  const policy = dispatchCapturePolicy.parse(JSON.parse(policyBytes.toString("utf8")));
  const profile = datasetProfile(proof, names);
  stopUnless(
    policy.datasets.length === 1 &&
      Object.keys(profile).every((key) => profile[key] === policy.datasets[0][key]) &&
      policy.enrollments.length === 1 &&
      policy.enrollments[0].epochId === proof.epochId &&
      policy.enrollments[0].datasetId === proof.datasetId,
    "capture_policy_scope_mismatch",
  );
  const receiptBytes = readPin(directory, receiptPin);
  const receipt = admitScopedReceipt(receiptBytes, receiptPin, policy, proof, appId);
  const binding = { receipt, receiptDigest: receiptPin, profile };
  const lookup = (kind) => proof.runId + "|" + rows[kind];
  if (!rowPin) {
    const selector = z.object({ dispatchId: z.string() }).strict().parse(selectorInput);
    stopUnless(
      ["primary", "duplicate", "failed"].some((kind) => selector.dispatchId === lookup(kind)),
      "dispatch_selection_outside_fixture",
    );
    const result = await observeDispatchRow(db, { ...binding, ...selector });
    return { state: result.row.state, artifact: publishRecord(directory, result) };
  }

  const selector = lineageSelector.parse(selectorInput);
  const selectedOccurrences = [selector.claim, selector.movePeer].filter(Boolean);
  stopUnless(
    selector.dispatchId === lookup("primary") &&
      selectedOccurrences.every(
        ({ droneId, specKey, claimId }) =>
          [rows.system, rows.otherSystem].includes(droneId) &&
          uuid.safeParse(claimId).success &&
          ["weight", "wingspan"].includes(specKey),
      ),
    "lineage_selection_outside_fixture",
  );
  const capture = assessDispatchCapture(
    receipt.event.captureId,
    [
      { kind: "receipt", expectedDigest: receiptPin, bytes: receiptBytes },
      { kind: "row", expectedDigest: rowPin, bytes: readPin(directory, rowPin) },
    ],
    policy,
  );
  stopUnless(
    [capture.predicates.capture_row_observed, capture.predicates.capture_projection_match].every(
      ({ state }) => state === "corroborated",
    ),
    "independent_capture_row_not_corroborated",
  );
  const result = await observeClaimLineage(db, { ...binding, selector });
  return { state: result.snapshot.state, artifact: publishRecord(directory, result) };
}

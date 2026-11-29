/**
 * D5 verification core: A and B only, no database. Replays the transformation into memory and
 * compares exact bytes. Snapshot metadata that A cannot reconstruct (drone rows without claims) is
 * checked for shape and internal bounds, never treated as a completeness proof.
 */
import { canonicalJson, hashCanon, hashIdList, hashText } from "./d5-shared";
import type { AFiles, BFiles } from "./d5-shared";
import { transformA } from "./d5-transform";
import { D5_E2_CONSUMER_SCHEMA_VERSION, transformationVersion, type D5Profile } from "./d5-types";

const HASH64 = /^[0-9a-f]{64}$/;

export function verifyD5(a: AFiles, b: BFiles, profile: D5Profile): string[] {
  const issues: string[] = [];
  const check = (ok: boolean, message: string): void => {
    if (!ok) issues.push(message);
  };

  // A file bytes and the counts that A itself can prove.
  check(
    a.manifest.claimsSha256 === hashText(a.claimsText),
    "A manifest claimsSha256 disagrees with claims bytes",
  );
  check(
    a.manifest.dispatchesSha256 === hashText(a.dispatchesText),
    "A manifest dispatchesSha256 disagrees with dispatches bytes",
  );
  check(
    a.manifest.claimOccurrenceCount === a.envelopes.length,
    "A claim occurrence count disagrees with claims file",
  );
  check(
    a.manifest.dispatchRowCount === a.dispatches.length,
    "A dispatch count disagrees with dispatches file",
  );
  check(
    a.manifest.dispatchVerificationCount === a.manifest.dispatchRowCount,
    "A dispatch verification count disagrees with the exported count",
  );
  const bearing = new Set(a.envelopes.map((e) => `${e.droneId}#${e.specIndex}`)).size;
  const drones = new Set(a.envelopes.map((e) => e.droneId)).size;
  check(
    a.manifest.claimBearingSpecAttributeCount === bearing,
    "A claim-bearing specAttribute count disagrees with the claims file",
  );
  check(
    a.manifest.specAttributeRowCount >= bearing,
    "A specAttribute count is below the claim-bearing count",
  );
  check(
    a.manifest.droneRowCount >= drones,
    "A drone count is below the number of drones in the claims file",
  );
  check(
    a.manifest.snapshotBoundary.orderedDispatchIdSha256 ===
      hashIdList(a.dispatches.map((d) => d["id"] as string)),
    "A orderedDispatchIdSha256 disagrees with exported dispatch ids",
  );
  check(
    HASH64.test(a.manifest.snapshotBoundary.orderedDroneIdSha256),
    "A orderedDroneIdSha256 is not a 64-hex hash",
  );

  // B manifest references A, never itself.
  check(
    b.manifest.transformationVersion === transformationVersion(profile),
    `B transformationVersion ${b.manifest.transformationVersion} is not supported`,
  );
  check(
    b.manifest.e2ConsumerSchemaVersion === D5_E2_CONSUMER_SCHEMA_VERSION,
    "B manifest does not target E2 1.2.0",
  );
  check(
    b.manifest.aManifestSha256 === hashCanon(a.manifest),
    "B aManifestSha256 disagrees with A manifest",
  );
  check(b.manifest.aClaimsSha256 === a.manifest.claimsSha256, "B aClaimsSha256 disagrees with A");
  check(
    b.manifest.aDispatchesSha256 === a.manifest.dispatchesSha256,
    "B aDispatchesSha256 disagrees with A",
  );

  // Replay from A and compare exact bytes.
  const replay = transformA(a, profile);
  for (const [label, expected, actual] of [
    ["candidateRowsSha256", replay.candidateRowsText, b.candidateRowsText],
    ["dispositionsSha256", replay.dispositionsText, b.dispositionsText],
    ["quarantineSha256", replay.quarantineText, b.quarantineText],
  ] as const) {
    check(
      hashText(actual) === hashText(expected),
      `B ${label} disagrees with a byte replay from A`,
    );
  }
  check(
    canonicalJson(b.manifest) === canonicalJson(replay.manifest),
    "B manifest disagrees with a replay from A",
  );

  // Accounting and traceability.
  check(
    b.manifest.occurrenceCount === b.dispositions.length,
    "B occurrenceCount disagrees with dispositions",
  );
  check(b.manifest.occurrenceCount === a.envelopes.length, "B occurrenceCount disagrees with A");
  check(
    b.manifest.candidateCount === b.candidateRows.length,
    "B candidateCount disagrees with candidate rows",
  );
  check(
    b.manifest.quarantinedCount === b.quarantine.length,
    "B quarantinedCount disagrees with quarantine records",
  );
  check(
    b.manifest.candidateCount + b.manifest.excludedCount + b.manifest.quarantinedCount ===
      b.manifest.occurrenceCount,
    "B accounting invariant N_A = candidates + excluded + quarantined is broken",
  );
  const candidateCount = b.dispositions.filter((d) => d.primaryOutcome === "candidate").length;
  const excludedCount = b.dispositions.filter((d) => d.primaryOutcome === "excluded").length;
  const quarantinedCount = b.dispositions.filter((d) => d.primaryOutcome === "quarantined").length;
  check(
    candidateCount === b.manifest.candidateCount,
    "candidate disposition count disagrees with manifest",
  );
  check(
    excludedCount === b.manifest.excludedCount,
    "excluded disposition count disagrees with manifest",
  );
  check(
    quarantinedCount === b.manifest.quarantinedCount,
    "quarantined disposition count disagrees with manifest",
  );
  b.dispositions.forEach((d, i) => {
    if (d.primaryOutcome === "candidate" && d.candidateOrdinal !== i + 1) {
      issues.push(`B disposition line ${i + 1} has a non-sequential candidateOrdinal`);
    }
  });

  return issues;
}

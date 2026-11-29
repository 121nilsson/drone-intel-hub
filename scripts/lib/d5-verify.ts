/**
 * D5 verification core: A and B only, no database. Replays the transformation into memory and
 * compares exact bytes. Snapshot metadata that A cannot reconstruct (drone rows without claims) is
 * checked for shape and internal bounds, never treated as a completeness proof.
 */
import {
  byCodeUnits,
  canonicalJson,
  compareEnvelopeLocator,
  fileHash,
  hashCanon,
  hashIdList,
  hashText,
} from "./d5-shared";
import type { AFiles, BFiles } from "./d5-shared";
import { transformA } from "./d5-transform";
import { D5_E2_CONSUMER_SCHEMA_VERSION, transformationVersion, type D5Profile } from "./d5-types";

const HASH64 = /^[0-9a-f]{64}$/;

/**
 * A is a frozen byte artifact, not just a set of records. A consistent-but-noncanonical A must be
 * rejected before replay: a replay only proves that the same input produced the same output.
 */
function checkJsonlFormat(text: string, label: string, issues: string[]): void {
  if (text.includes("\r")) issues.push(`${label} contains CR bytes; only LF is allowed`);
  if (text.length > 0) {
    if (!text.endsWith("\n")) issues.push(`${label} has no trailing LF`);
    if (text.endsWith("\n\n")) issues.push(`${label} has more than one trailing LF`);
  }
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.length === 0) {
      // Only the single empty element after the trailing LF is allowed; an empty file has just it.
      if (i !== lines.length - 1) issues.push(`${label} line ${i + 1} is blank`);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (e) {
      issues.push(`${label} line ${i + 1} is not JSON: ${(e as Error).message}`);
      continue;
    }
    if (canonicalJson(parsed) !== line) {
      issues.push(`${label} line ${i + 1} is not canonical JSON`);
    }
  }
}

export function verifyD5(a: AFiles, b: BFiles, profile: D5Profile): string[] {
  const issues: string[] = [];
  const check = (ok: boolean, message: string): void => {
    if (!ok) issues.push(message);
  };

  // Independent A-format checks, before any replay is allowed to count as evidence.
  checkJsonlFormat(a.claimsText, "A claims", issues);
  checkJsonlFormat(a.dispatchesText, "A dispatches", issues);
  const claimLines = a.claimsText.length === 0 ? 0 : a.claimsText.split("\n").length - 1;
  const dispatchLines = a.dispatchesText.length === 0 ? 0 : a.dispatchesText.split("\n").length - 1;
  check(
    claimLines === a.envelopes.length,
    "A claims file line count disagrees with parsed envelopes",
  );
  check(
    dispatchLines === a.dispatches.length,
    "A dispatches file line count disagrees with parsed dispatches",
  );
  for (let i = 1; i < a.envelopes.length; i += 1) {
    if (compareEnvelopeLocator(a.envelopes[i - 1]!, a.envelopes[i]!) >= 0) {
      issues.push(`A claims line ${i + 1} is not in canonical locator order`);
    }
  }
  const locators = new Set(a.envelopes.map((e) => `${e.droneId}#${e.specIndex}#${e.claimIndex}`));
  check(locators.size === a.envelopes.length, "A contains a duplicate claim locator");
  const dispatchIds = new Set(a.dispatches.map((d) => d["id"] as string));
  check(dispatchIds.size === a.dispatches.length, "A contains a duplicate dispatch id");
  for (let i = 1; i < a.dispatches.length; i += 1) {
    const prev = a.dispatches[i - 1]!["id"] as string;
    const cur = a.dispatches[i]!["id"] as string;
    if (byCodeUnits(prev, cur) >= 0) issues.push(`A dispatches line ${i + 1} is not in id order`);
  }

  // A file bytes and the counts that A itself can prove.
  check(
    a.manifest.claimsSha256 === fileHash(a.claimsBytes, a.claimsText),
    "A manifest claimsSha256 disagrees with claims bytes",
  );
  check(
    a.manifest.dispatchesSha256 === fileHash(a.dispatchesBytes, a.dispatchesText),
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
  for (const [label, expected, actual, bytes] of [
    ["candidateRowsSha256", replay.candidateRowsText, b.candidateRowsText, b.candidateRowsBytes],
    ["dispositionsSha256", replay.dispositionsText, b.dispositionsText, b.dispositionsBytes],
    ["quarantineSha256", replay.quarantineText, b.quarantineText, b.quarantineBytes],
  ] as const) {
    check(
      fileHash(bytes, actual) === hashText(expected),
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
  // candidateOrdinal is the line number in candidate-rows.jsonl, not in dispositions.jsonl.
  let ordinal = 0;
  b.dispositions.forEach((d, i) => {
    if (d.primaryOutcome === "candidate") {
      ordinal += 1;
      if (d.candidateOrdinal !== ordinal) {
        issues.push(
          `B disposition line ${i + 1} has candidateOrdinal ${String(d.candidateOrdinal)}, expected ${ordinal}`,
        );
      }
      const row = b.candidateRows[d.candidateOrdinal - 1];
      if (row !== undefined && hashCanon(row) !== d.candidateRowSha256) {
        issues.push(`B disposition line ${i + 1} points at the wrong candidate row hash`);
      }
    } else if (d.candidateOrdinal !== null || d.candidateRowSha256 !== null) {
      issues.push(`B disposition line ${i + 1} has candidate fields on a non-candidate`);
    }
  });

  return issues;
}

import { canonicalJsonStringify as canonical } from "../drone/claim-fingerprint.ts";
import { compare, sorted, unique } from "../provenance/admission.ts";
import type { AssessmentState } from "../provenance/contract.ts";
import {
  admitCaptureEvidence,
  assessDispatchCapture,
  compareCaptureRow,
  type CaptureEvidenceInput,
} from "./capture-assessment.ts";
import { dispatchCapturePolicy } from "./capture-evidence.ts";
import {
  admitLineageEvidence,
  type AdmittedLineage,
  type LineageEvidenceDisposition,
  type LineageEvidenceInput,
} from "./lineage-admission.ts";
import { captureUuid } from "./capture-contract.ts";
import {
  lineagePolicy,
  type LineageSnapshot,
  type ObservedOccurrence,
} from "./lineage-observation.ts";
import {
  analystMoveLink,
  candidateDispatchLink,
  candidateRowObserved,
  claimCandidateLink,
  claimOccurrenceObserved,
  occurrenceValue,
  predicate,
  type Predicate,
} from "./lineage-relationships.ts";

const states: AssessmentState[] = [
  "conflicting",
  "invalid",
  "corroborated",
  "declared",
  "unavailable",
];
const isAdverse = ({ state }: Pick<Predicate, "state">) =>
  state === "conflicting" || state === "invalid";
const conflict = (reason: string) => predicate("conflicting", reason);
const unavailable = (reason: string) => predicate("unavailable", reason);
const summarized = (results: Predicate[], fallback = "no_admitted_observation") => ({
  state: states.find((state) => results.some((result) => result.state === state)) ?? "unavailable",
  reasons: sorted(results.length > 0 ? results.map(({ reason }) => reason) : [fallback]),
});

type Observed = AdmittedLineage & { snapshot: LineageSnapshot };
type OccurrenceRef = Pick<ObservedOccurrence, "droneRef" | "specRef" | "claimId">;
const occurrenceScope = ({ droneRef, specRef, claimId }: OccurrenceRef): OccurrenceRef => ({
  droneRef,
  specRef,
  claimId,
});
function occurrenceKey({ droneRef, specRef, claimId }: OccurrenceRef) {
  return canonical([droneRef, specRef, claimId]);
}
const candidateKey = (id: string) => `candidate:${id}`;
const dispatchKey = (id: string) => `dispatch:${id}`;
const droneKey = (id: string) => `drone:${id}`;
const claimKey = (ref: OccurrenceRef) => `claim:${occurrenceKey(ref)}`;
const revisionKey = (subject: string, revision: string) => `${subject}@${revision}`;
const movePairKey = (a: OccurrenceRef, b: OccurrenceRef) =>
  canonical([occurrenceKey(a), occurrenceKey(b)].sort(compare));
function group<T>(items: Iterable<T>, key: (entry: T) => string) {
  const index = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const existing = index.get(id);
    if (existing) existing.push(item);
    else index.set(id, [item]);
  }
  return [...index].sort(([left], [right]) => compare(left, right));
}

/** Detect inconsistent projections even if two envelopes claim the same exact row hash. */
function conflictingRows(observed: Observed[]) {
  const facts = new Map<string, Set<string>>();
  function record(key: string, fact: unknown) {
    const values = facts.get(key) ?? new Set<string>();
    values.add(canonical(fact));
    facts.set(key, values);
  }
  for (const { observation, snapshot } of observed) {
    const { dispatch, candidate, claim, movePeer } = snapshot;
    if (dispatch.row.state === "found") {
      const key = revisionKey(dispatchKey(observation.rowRef), dispatch.row.revision);
      if (dispatch.bytesDigest) record(key, dispatch.bytesDigest);
      record(`${key}:capture`, dispatch.row);
      const { lineage, outputIdListed, bytesDigest, row, ...factsFromDispatch } = dispatch;
      const marker = "value" in lineage ? [lineage.value.attempt, lineage.value.result] : lineage;
      if (bytesDigest) {
        record(`${key}:attempt`, [factsFromDispatch, marker]);
        record(`${key}:output:${observation.candidateId}`, [
          outputIdListed,
          "value" in lineage ? lineage.value.selectedOutput : null,
        ]);
      }
    }
    if (candidate.state === "found") {
      const key = candidateKey(observation.candidateId);
      if (candidate.bytesDigest) record(revisionKey(key, candidate.revision), candidate);
      if (candidate.projection && "value" in candidate.projection.lineage)
        record(`${key}:identity`, [
          candidate.projection.rowRef,
          candidate.projection.lineage.value,
        ]);
      if (candidate.projection?.specs) record(`${key}:payload`, candidate.projection.specs);
    }
    for (const occurrence of [claim, movePeer]) {
      if (!occurrence || occurrence.row.state !== "found") continue;
      const { revision, bytesDigest } = occurrence.row;
      if (bytesDigest) {
        record(revisionKey(droneKey(occurrence.droneRef), revision), bytesDigest);
        record(revisionKey(claimKey(occurrence), revision), occurrence.row.occurrence);
      }
      const value = occurrenceValue(occurrence);
      if (value && occurrence.claimId)
        record(`${claimKey(occurrence)}:payload`, [value.payload, value.rowRef]);
      if (value && "value" in value.lineage)
        record(`${claimKey(occurrence)}:identity`, value.lineage.value);
    }
  }
  return new Set([...facts].filter(([, values]) => values.size > 1).map(([key]) => key));
}

function occurrencePredicates(occurrence: ObservedOccurrence, conflicts: Set<string>) {
  const row = occurrence.row;
  const key = claimKey(occurrence);
  const rowConflict =
    row.state === "found" &&
    (conflicts.has(revisionKey(droneKey(occurrence.droneRef), row.revision)) ||
      conflicts.has(revisionKey(key, row.revision)));
  const identityConflict = conflicts.has(`${key}:identity`) || conflicts.has(`${key}:payload`);
  const marker = occurrenceValue(occurrence)?.lineage;
  return {
    observed: rowConflict
      ? conflict("contradictory_drone_or_claim_observations_at_revision")
      : claimOccurrenceObserved(occurrence),
    lineageConflict: identityConflict
      ? conflict("claim_payload_or_placement_changed_across_revisions")
      : marker?.state === "invalid"
        ? predicate("invalid", "claim_processing_marker_invalid")
        : null,
  };
}

function describeObservation({ observation, digest }: AdmittedLineage) {
  const snapshot = observation.snapshot;
  const describeClaim = (entry: ObservedOccurrence | null) => {
    if (!entry || entry.row.state !== "found") return entry?.row ?? null;
    return {
      state: entry.row.occurrence.state,
      revision: entry.row.revision,
      bytesDigest: entry.row.bytesDigest,
      kind: occurrenceValue(entry)?.kind ?? null,
    };
  };
  return {
    digest,
    observedAt: observation.observedAt,
    state: snapshot.state,
    claim: observation.claim,
    movePeer: observation.movePeer,
    ...(snapshot.state === "observed"
      ? {
          dispatchRevision:
            snapshot.dispatch.row.state === "found" ? snapshot.dispatch.row.revision : null,
          dispatchBytesDigest: snapshot.dispatch.bytesDigest,
          processingAttempt:
            "value" in snapshot.dispatch.lineage ? snapshot.dispatch.lineage.value.attempt : null,
          selectedOutput:
            "value" in snapshot.dispatch.lineage
              ? snapshot.dispatch.lineage.value.selectedOutput
              : null,
          candidate:
            snapshot.candidate.state === "found"
              ? {
                  state: "found",
                  revision: snapshot.candidate.revision,
                  bytesDigest: snapshot.candidate.bytesDigest,
                  status: snapshot.candidate.projection?.status ?? null,
                  resolvedBy: snapshot.candidate.projection?.resolvedBy ?? null,
                  targetDroneRef: snapshot.candidate.projection?.targetDroneRef ?? null,
                  attempt:
                    snapshot.candidate.projection?.lineage.state === "present"
                      ? snapshot.candidate.projection.lineage.value.attempt
                      : null,
                }
              : snapshot.candidate,
          claimRevision: describeClaim(snapshot.claim),
          movePeerRevision: describeClaim(snapshot.movePeer),
        }
      : {}),
  };
}

export function assessClaimLineage(
  captureIdInput: string,
  captureInputs: CaptureEvidenceInput[],
  lineageInputs: LineageEvidenceInput[],
  capturePolicyInput?: unknown,
  lineagePolicyInput?: unknown,
) {
  const captureId = captureUuid.parse(captureIdInput);
  const capturePolicy = dispatchCapturePolicy.safeParse(capturePolicyInput).data;
  const policy = lineagePolicy.safeParse(lineagePolicyInput).data;
  const receiptEntries = captureInputs.flatMap((input) => {
    if (input.kind !== "receipt") return [];
    const admitted = admitCaptureEvidence(input, capturePolicy);
    return "receipt" in admitted && admitted.receipt
      ? [{ receipt: admitted.receipt, digest: admitted.digest }]
      : [];
  });
  const entries = lineageInputs.map((input) =>
    admitLineageEvidence(input, captureId, receiptEntries, capturePolicy, policy),
  );
  const admitted = unique(
    entries.flatMap(({ admitted }) => (admitted ? [admitted] : [])),
    ({ digest }) => digest,
  ).sort((a, b) => compare(a.digest, b.digest));
  const rejected = unique(
    entries.flatMap(({ rejection }) => (rejection ? [rejection] : [])),
    ({ digest }) => digest,
  ).sort((a, b) => compare(a.digest, b.digest));
  const observations = admitted.flatMap((entry): Observed[] =>
    entry.observation.snapshot.state === "observed"
      ? [{ ...entry, snapshot: entry.observation.snapshot }]
      : [],
  );
  const conflicts = conflictingRows(observations);
  const capture = assessDispatchCapture(captureId, captureInputs, capturePolicy);
  const baseCapture = [
    capture.predicates.capture_event_observed,
    capture.predicates.capture_row_observed,
    capture.predicates.capture_projection_match,
  ];
  const baseAdverse = baseCapture.filter(isAdverse);
  const invalidCapturePin = capture.evidence.some(
    ({ kind, digest, state }) =>
      digest &&
      state === "invalid" &&
      !capturePolicy?.revokedDigests?.includes(digest) &&
      capturePolicy?.pins.some((pin) => pin.kind === kind && pin.digest === digest),
  );
  const problems = observations.flatMap(({ observation, receipt, snapshot }) => {
    const { row } = snapshot.dispatch;
    const comparisons = compareCaptureRow(receipt, { ...observation, row });
    const key =
      row.state === "found" ? revisionKey(dispatchKey(observation.rowRef), row.revision) : null;
    return [
      comparisons.projection,
      comparisons.content,
      ...(key &&
      (conflicts.has(key) || conflicts.has(`${key}:capture`) || conflicts.has(`${key}:attempt`))
        ? [conflict("contradictory_dispatch_rows_at_revision")]
        : []),
    ].filter(isAdverse);
  });
  const capturePredicate = summarized(
    [
      ...baseAdverse.flatMap(({ state, reasons }) =>
        reasons.map((reason) => predicate(state, reason)),
      ),
      ...problems,
      ...(invalidCapturePin
        ? [predicate("invalid", "pinned_capture_evidence_failed_admission")]
        : []),
      ...capture.predicates.capture_original_text_match.reasons.flatMap((reason) =>
        isAdverse(capture.predicates.capture_original_text_match)
          ? [predicate(capture.predicates.capture_original_text_match.state, reason)]
          : [],
      ),
      ...(baseCapture.every(({ state }) => state === "corroborated")
        ? [predicate("corroborated", "capture_event_and_projection_independently_observed")]
        : []),
    ],
    "independent_2c1_receipt_and_dispatch_row_required",
  );
  const blocked = entries.some(({ blocking }) => blocking)
    ? predicate("invalid", "pinned_lineage_evidence_failed_admission")
    : null;

  const occurrences = observations.flatMap(({ snapshot, digest }) =>
    [snapshot.claim, snapshot.movePeer].flatMap((occurrence) =>
      occurrence ? [{ occurrence, digest }] : [],
    ),
  );
  const occurrencesByKey = new Map(
    group(occurrences, ({ occurrence }) => occurrenceKey(occurrence)),
  );
  const subjects = group([...admitted, ...rejected], (entry) =>
    "observation" in entry ? entry.observation.candidateId : entry.candidateId,
  );
  const candidates = subjects.map(
    // A scoped conflict remains reportable even when the candidate has no admitted snapshot.
    ([candidateId, candidateEvidence]) => {
      const evidence = candidateEvidence.filter((entry) => "observation" in entry);
      const adverseEvidence = candidateEvidence
        .filter((entry) => "reason" in entry)
        .map(({ digest, reason }) => ({ digest, reason }));
      const key = candidateKey(candidateId);
      const outputConflict = (snapshot: LineageSnapshot, rowRef: string) =>
        snapshot.dispatch.row.state === "found" &&
        conflicts.has(
          `${revisionKey(dispatchKey(rowRef), snapshot.dispatch.row.revision)}:output:${candidateId}`,
        );
      const rows = evidence.map((entry) => {
        const { observation } = entry;
        const { snapshot } = observation;
        if (snapshot.state !== "observed") {
          const status = unavailable(snapshot.state);
          return { entry, row: status, link: status, snapshot: null };
        }
        const { candidate } = snapshot;
        const row =
          candidate.state === "found" && conflicts.has(revisionKey(key, candidate.revision))
            ? conflict("contradictory_candidate_observations_at_revision")
            : candidateRowObserved(snapshot);
        const link = isAdverse(row)
          ? row
          : conflicts.has(`${key}:identity`)
            ? conflict("candidate_processing_identity_changed")
            : candidate.state === "found" && candidate.projection?.lineage.state === "invalid"
              ? predicate("invalid", "candidate_processing_marker_invalid")
              : outputConflict(snapshot, observation.rowRef)
                ? conflict("dispatch_candidate_output_conflicts")
                : candidateDispatchLink(entry, snapshot);
        return { entry, row, link, snapshot };
      });
      const candidateRow = summarized([
        ...rows.map(({ row }) => row),
        ...(blocked ? [blocked] : []),
      ]);
      const captureFailure =
        capturePredicate.state === "corroborated"
          ? null
          : predicate(
              capturePredicate.state,
              "independent_capture_anchor_unavailable_or_conflicting",
            );
      const globalLinkIssues = [
        ...(captureFailure ? [captureFailure] : []),
        ...(blocked ? [blocked] : []),
        ...adverseEvidence.map(({ reason }) =>
          reason === "dataset_binding_mismatch" ? conflict(reason) : predicate("invalid", reason),
        ),
        ...rows.map(({ link }) => link).filter(isAdverse),
      ];
      const suppressPositive = Boolean(captureFailure || blocked || adverseEvidence.length);
      const linkage = summarized([
        ...rows
          .map(({ link }) => link)
          .filter((link) => !suppressPositive || link.state !== "corroborated"),
        ...globalLinkIssues,
      ]);

      const observedClaims = group(
        rows.flatMap(({ snapshot, entry, link }) => {
          if (!snapshot) return [];
          return [snapshot.claim, snapshot.movePeer].flatMap((occurrence) =>
            occurrence ? [{ occurrence, entry, snapshot, link }] : [],
          );
        }),
        ({ occurrence }) => occurrenceKey(occurrence),
      );
      const claimFindings = observedClaims.map(([id, samples]) => {
        const scope = samples[0]!.occurrence;
        const related = occurrencesByKey.get(id) ?? [];
        const relatedResults = related.map(({ occurrence }) =>
          occurrencePredicates(occurrence, conflicts),
        );
        const adverseOccurrences = relatedResults.map(({ observed }) => observed).filter(isAdverse);
        const adverseClaims = relatedResults.flatMap(({ lineageConflict }) =>
          lineageConflict ? [lineageConflict] : [],
        );
        const modified = conflicts.has(`${key}:payload`)
          ? [conflict("candidate_spec_payload_changed_across_revisions")]
          : [];
        const links = samples.map(({ entry, snapshot, link, occurrence }) =>
          claimCandidateLink(entry, snapshot, occurrence, link),
        );
        return {
          claim: occurrenceScope(scope),
          kinds: sorted(
            related.flatMap(({ occurrence }) => occurrenceValue(occurrence)?.kind ?? []),
          ),
          evidence: sorted(related.map(({ digest }) => digest)),
          predicates: {
            claim_occurrence_observed: summarized([
              ...relatedResults.map(({ observed }) => observed),
              ...(blocked ? [blocked] : []),
            ]),
            claim_candidate_lineage: summarized([
              ...links.filter((link) => !suppressPositive || link.state !== "corroborated"),
              ...adverseOccurrences,
              ...adverseClaims,
              ...modified,
              ...globalLinkIssues,
            ]),
          },
        };
      });
      const movePairs = group(
        rows.flatMap((sample) =>
          sample.snapshot?.claim && sample.snapshot.movePeer
            ? [
                {
                  ...sample,
                  snapshot: sample.snapshot,
                  claim: sample.snapshot.claim,
                  peer: sample.snapshot.movePeer,
                },
              ]
            : [],
        ),
        ({ claim, peer }) => movePairKey(claim, peer),
      );
      const moves = movePairs.map(([, samples]) => {
        const findings = samples.map(({ entry, snapshot, link }) =>
          analystMoveLink(entry, snapshot, link),
        );
        const { claim, peer } = samples[0]!;
        const adverseClaims = [claim, peer].flatMap((side) =>
          (occurrencesByKey.get(occurrenceKey(side)) ?? []).flatMap(({ occurrence }) => {
            const result = occurrencePredicates(occurrence, conflicts);
            return [
              result.observed,
              ...(result.lineageConflict ? [result.lineageConflict] : []),
            ].filter(isAdverse);
          }),
        );
        return {
          pair: [claim, peer]
            .map(occurrenceScope)
            .sort((left, right) => compare(occurrenceKey(left), occurrenceKey(right))),
          evidence: sorted(samples.map(({ entry }) => entry.digest)),
          analyst_move_relationship: summarized([
            ...findings.filter((finding) => !suppressPositive || finding.state !== "corroborated"),
            ...adverseClaims,
            ...globalLinkIssues,
            ...(conflicts.has(`${key}:payload`)
              ? [conflict("candidate_spec_payload_changed_across_revisions")]
              : []),
          ]),
        };
      });
      return {
        candidateId,
        predicates: {
          candidate_row_observed: candidateRow,
          candidate_dispatch_linkage: linkage,
          processing_execution_binding: summarized([
            unavailable("analysis_execution_observer_unsupported"),
          ]),
        },
        observations: evidence.map(describeObservation),
        ...(adverseEvidence.length ? { adverseEvidence } : {}),
        claims: claimFindings,
        moves,
      };
    },
  );
  return {
    schemaVersion: "claim-lineage-assessment-1.0.0" as const,
    captureId,
    coverage: "partial" as const,
    lineagePolicy: policy ? "configured" : lineagePolicyInput === undefined ? "missing" : "invalid",
    capture: { ...capture, capture_lineage_anchor: capturePredicate },
    evidence: sorted(
      entries.map(({ digest, disposition }) => canonical({ digest, disposition })),
    ).map(
      (entry) =>
        JSON.parse(entry) as { digest: string | null; disposition: LineageEvidenceDisposition },
    ),
    candidates,
  };
}

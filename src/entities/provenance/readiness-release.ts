import { admitEvidence, sorted, unique, type Entry } from "./admission.ts";
import { verifyReleaseEvidence } from "./assessment.ts";
import { buildPredicates, deploymentPredicates, type EvidenceInput } from "./contract.ts";
import { check, nanoseconds, result } from "./readiness-checks.ts";
import type { AuditManifest } from "./readiness-contract.ts";
import type { inventory } from "./readiness-inputs.ts";

export function releaseChecks(
  scope: AuditManifest["scope"],
  files: ReturnType<typeof inventory>["files"],
  policy: ReturnType<typeof inventory>["release"],
  receiptTimes: string[],
) {
  const inputs = files.flatMap((file): EvidenceInput[] =>
    (file.kind === "build" || file.kind === "deployment") &&
    file.bytes &&
    file.disposition === "pinned"
      ? [{ kind: file.kind, expectedDigest: file.digest, bytes: file.bytes }]
      : [],
  );
  const entries = inputs.map((input) => admitEvidence(input, policy));
  const assessed = verifyReleaseEvidence(inputs, policy.config ?? undefined);
  const conflicts = unique(
    assessed.assessments.flatMap((item) => item.conflicts),
    (item) => JSON.stringify(item),
  );
  const conflictsByFile = new Map<string, Map<string, Set<string>>>();
  for (const { reason, evidence } of [
    ...conflicts,
    ...assessed.evidence.flatMap((file) => file.conflicts ?? []),
  ]) {
    for (const { digest } of evidence) {
      const byReason = conflictsByFile.get(digest) ?? new Map<string, Set<string>>();
      const related = byReason.get(reason) ?? new Set<string>();
      for (const item of evidence) related.add(item.digest);
      byReason.set(reason, related);
      conflictsByFile.set(digest, byReason);
    }
  }
  const builds = entries.filter(
    ({ build, reference }) => reference && build?.attemptId === scope.buildAttemptId,
  );
  const refs = (samples: Entry[]) =>
    samples.flatMap(({ reference }) => (reference ? [reference.digest] : []));
  const checks = buildPredicates.map((predicate) => {
    const item = assessed.assessments.find(
      ({ subject, predicate: name }) =>
        name === predicate &&
        subject.kind === "build_attempt" &&
        subject.attemptId === scope.buildAttemptId,
    );
    return check(
      predicate,
      scope.buildAttemptId,
      "operator_observation",
      [item],
      [
        ...refs(builds),
        ...(item?.conflicts.flatMap(({ evidence }) => evidence.map(({ digest }) => digest)) ?? []),
      ],
    );
  });
  const selectedBuild = new Set(refs(builds));
  const bounds = [scope.beforeDeploymentId, scope.afterDeploymentId];
  const brackets = bounds.map((id) =>
    entries.filter(({ deployment, reference }) => reference && deployment?.observationId === id),
  );
  for (const [index, id] of bounds.entries()) {
    const selected = brackets[index]!;
    for (const predicate of deploymentPredicates) {
      const item = assessed.assessments.find(
        ({ subject, predicate: name }) =>
          name === predicate &&
          subject.kind === "deployment_container" &&
          subject.observationId === id &&
          subject.containerId === scope.containerId,
      );
      checks.push(
        check(
          predicate,
          id,
          "operator_observation",
          [item],
          [
            ...refs(selected),
            ...(item?.admittedEvidence.map(({ digest }) => digest) ?? []),
            ...(item?.conflicts.flatMap(({ evidence }) => evidence.map(({ digest }) => digest)) ??
              []),
          ],
          predicate === "runtime_profile_conformance" ? "optional" : "required",
        ),
      );
    }
    const identity = selected.map(({ deployment }) => {
      const item = deployment!;
      const execution = item.containers.find(({ id }) => id === scope.containerId)?.execution.value;
      if (!execution || !item.complete)
        return result("unavailable", "complete_selected_execution_observation_required");
      if (
        item.engine?.id !== scope.engineId ||
        execution.generation.id !== scope.generationId ||
        execution.artifact.id !== scope.imageId ||
        !selectedBuild.has(item.buildReference.value?.evidence.digest ?? "")
      )
        return result("conflicting", "selected_execution_or_build_reference_mismatch");
      if (item.observedAt > nanoseconds(scope.asOf))
        return result("invalid", "deployment_observed_after_evaluation");
      if (!receiptTimes.length) return result("unavailable", "receipt_time_unavailable");
      if (
        !receiptTimes.every((time) =>
          index === 0 ? item.observedAt < time : item.startedAt > time,
        )
      )
        return result("unavailable", "selected_deployment_does_not_bracket_receipts");
      return result(
        "corroborated",
        "selected_execution_brackets_receipts_with_exact_build_reference",
      );
    });
    checks.push(
      check("selected_deployment_bracket", id, "operator_observation", identity, refs(selected)),
    );
  }
  return {
    checks,
    execution: policy.config ? { inputs, policy: policy.config } : undefined,
    evidence: assessed.evidence.flatMap((file) =>
      file.digest
        ? [
            {
              ...file,
              conflicts: [...(conflictsByFile.get(file.digest) ?? [])].map(([reason, digests]) => ({
                reason,
                evidenceDigests: sorted(digests),
              })),
            },
          ]
        : [],
    ),
    builds: builds.flatMap(({ build, reference }) =>
      build && reference
        ? [
            {
              digest: reference.digest,
              observedAt: build.observedAt,
              sourceCommit: build.source.commit,
              sourceTree: build.source.tree,
              tools: build.tools,
            },
          ]
        : [],
    ),
  };
}

import { admitEvidence, configurePolicy, unique } from "../provenance/admission.ts";
import {
  executionSchema,
  type AssessmentState,
  type EvidenceInput,
} from "../provenance/contract.ts";
import type { DispatchReceiptV1 } from "./capture-evidence.ts";

export type DispatchExecutionEvidence = { policy: unknown; inputs: EvidenceInput[] };
type Binding = {
  state: AssessmentState;
  reasons: string[];
  generationId?: string;
  artifactId?: string;
  evidenceDigests?: string[];
};
const binding = (state: AssessmentState, reason: string): Binding => ({ state, reasons: [reason] });

/** A continuity inference under an explicitly trusted Docker host clock and retained observations. */
export function assessCaptureExecution(
  receipts: DispatchReceiptV1[],
  clockEnrolled: boolean,
  release?: DispatchExecutionEvidence,
): Binding {
  if (!receipts.length || !clockEnrolled || !release)
    return binding("unavailable", "generation_binding_evidence_unavailable");
  const { engineId, containerId } = receipts[0]!.stream;
  const policy = configurePolicy(release.policy);
  if (!policy.config?.evidenceSchemas.includes(executionSchema))
    return binding("unavailable", "execution_policy_unavailable");
  const entries = unique(
    release.inputs
      .map((input) => admitEvidence(input, policy))
      .filter((entry) => entry.reference !== undefined),
    (entry) => entry.reference!.digest,
  );
  const deployments = entries.flatMap(({ deployment, reference }) => {
    if (!deployment || deployment.engine?.id !== engineId) return [];
    const candidate = deployment.containers.find(({ id }) => id === containerId);
    if (!candidate) return [];
    const execution = candidate.execution.value;
    return [
      {
        deployment,
        reference: reference!,
        candidate,
        execution:
          execution &&
          !policy.config?.revoked?.executionObservationIds.includes(execution.observationId)
            ? execution
            : undefined,
      },
    ];
  });
  if (
    new Set(deployments.map(({ deployment }) => deployment.observationId)).size !==
    deployments.length
  )
    return binding("conflicting", "deployment_observation_identity_conflict");
  const samples = deployments.flatMap((entry) =>
    entry.execution && entry.deployment.complete ? [{ ...entry, execution: entry.execution }] : [],
  );
  const times = receipts.map(({ dockerTimestamp }) => dockerTimestamp).sort();
  const generations = new Set(samples.map(({ execution }) => execution.generation.id));
  const brackets = [...generations].flatMap((generationId) => {
    const group = samples.filter(({ execution }) => execution.generation.id === generationId);
    const left = group.find(({ deployment }) => deployment.observedAt < times[0]!);
    const right = group.find(({ deployment }) => deployment.startedAt > times.at(-1)!);
    return left && right ? [{ generationId, left, right, group }] : [];
  });
  if (brackets.length > 1)
    return binding("conflicting", "multiple_execution_generations_bracket_event");
  const bracket = brackets[0];
  if (!bracket) return binding("unavailable", "event_generation_not_bracketed");
  const { left, right, group, generationId } = bracket;
  const { execution } = left;
  const signature = (sample: typeof execution) =>
    JSON.stringify([
      sample.artifact.id,
      sample.createdAt,
      sample.scope.project,
      sample.scope.service,
    ]);
  if (
    left.execution.observationId === right.execution.observationId ||
    group.some((sample) => signature(sample.execution) !== signature(execution)) ||
    deployments.some((sample) => {
      return (
        sample.deployment.observedAt >= left.deployment.startedAt &&
        sample.deployment.startedAt <= right.deployment.observedAt &&
        sample.execution?.generation.id !== generationId
      );
    })
  )
    return binding("conflicting", "incompatible_container_samples_in_bracket");
  if (!policy.config.artifactKinds.includes(execution.artifact.kind))
    return binding("unavailable", "execution_artifact_kind_disallowed");
  const buildEntries = entries.flatMap(({ build, reference }) =>
    build ? [{ build, reference: reference! }] : [],
  );
  const builds = buildEntries.filter(
    ({ build }) =>
      build.engine.id === engineId &&
      build.observedAt <= execution.observedAt &&
      build.artifact.id === execution.artifact.id &&
      build.artifact.platform.startsWith(`${execution.engine.os}/`),
  );
  if (!builds.length) return binding("unavailable", "matching_pinned_build_image_unavailable");
  const buildSources = new Set(
    builds.map(({ build }) =>
      JSON.stringify([
        build.source.repository,
        build.source.commit,
        build.source.tree,
        build.artifact.platform,
      ]),
    ),
  );
  if (buildSources.size > 1) return binding("conflicting", "matching_image_build_sources_conflict");
  if (
    builds.some(
      ({ build }) =>
        buildEntries.filter((candidate) => candidate.build.attemptId === build.attemptId).length >
        1,
    )
  )
    return binding("conflicting", "build_observation_identity_conflict");
  return {
    ...binding("corroborated", "event_bracketed_in_observed_generation_and_build_image"),
    generationId,
    artifactId: execution.artifact.id,
    evidenceDigests: [
      left.reference.digest,
      right.reference.digest,
      ...builds.map(({ reference }) => reference.digest),
    ].sort(),
  };
}

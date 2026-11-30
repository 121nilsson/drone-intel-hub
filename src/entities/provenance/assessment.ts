import {
  buildPredicates,
  containerId,
  deploymentPredicates,
  executionSchema,
  uuid,
  verifier,
  type AssessmentState,
  type AssessmentV1,
  type Conflict,
  type EvidenceAudit,
  type EvidenceInput,
  type EvidenceReference,
  type PolicyIdentity,
  type Predicate,
  type Problem,
  type Subject,
  type VerificationPolicyV1,
  type VerificationReportV1,
} from "./contract.ts";
import {
  admitEvidence,
  configurePolicy,
  evidenceKey,
  missingEvidence,
  sorted,
  unique,
  type Entry,
} from "./admission.ts";
import { checkRuntime, type Candidate, type Deployment } from "./observations.ts";

const limitations = [
  "operator_and_docker_must_be_trusted",
  "independent_control_of_policy_source_is_assumed",
  "no_cryptographic_attestation",
  "no_dispatch_or_adapter_attribution",
];
type Facts = NonNullable<AssessmentV1["facts"]>;
type Outcome = {
  state: AssessmentState;
  reasons: string[];
  evidence?: EvidenceReference[];
  conflicts?: Conflict[];
  facts?: Facts;
  limitations?: string[];
};
type Scope = { entry: Entry; deployment: Deployment; candidate: Candidate };
type Run = ReturnType<typeof configurePolicy>;
type Execution = NonNullable<Candidate["execution"]["value"]>;
type RunningScope = Scope & { reference: EvidenceReference; execution: Execution };

const outcome = (state: AssessmentState, reason: string): Outcome => ({ state, reasons: [reason] });
const problemOutcome = ({ state, reason }: Problem) => outcome(state, reason);
const exclude = ({ audit }: Entry): Outcome => ({
  state: audit.state as Problem["state"],
  reasons: audit.reasons,
});
const references = (items: Iterable<EvidenceReference>) => unique(items, evidenceKey);
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

function conflictOutcome(conflicts: Conflict[]): Outcome {
  return {
    state: "conflicting",
    reasons: conflicts.map(({ reason }) => reason),
    evidence: conflicts.flatMap(({ evidence }) => evidence),
    conflicts,
  };
}

function addConflict(
  conflicts: Conflict[],
  reason: string,
  a: EvidenceReference,
  b: EvidenceReference,
) {
  conflicts.push({ reason, evidence: references([a, b]) });
}

function grouped<T>(items: Iterable<T>, key: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

type AdmittedEntry = Entry & { reference: EvidenceReference };
const isAdmitted = (entry: Entry): entry is AdmittedEntry => entry.reference !== undefined;
function buildConflicts(entries: Entry[]): Conflict[] {
  const admitted = entries.filter(isAdmitted);
  const first = admitted[0];
  if (!first) return [];
  const conflicts: Conflict[] = [];
  for (const entry of admitted.slice(1)) {
    if (!same(first.build, entry.build))
      addConflict(conflicts, "build_attempt_conflict", first.reference, entry.reference);
  }
  return conflicts;
}

function deploymentHeaderConflicts(entries: Entry[]): Conflict[] {
  const admitted = entries.filter(isAdmitted);
  const conflicts: Conflict[] = [];
  for (const [index, a] of admitted.entries()) {
    for (const b of admitted.slice(index + 1)) {
      const left = a.deployment!;
      const right = b.deployment!;
      const header = (d: Deployment) => [
        d.engine,
        d.scope,
        d.startedAt,
        d.observedAt,
        d.runtimeProfile,
      ];
      if (
        !same(header(left), header(right)) ||
        (left.complete &&
          right.complete &&
          !same(
            left.containers.map(({ id }) => id),
            right.containers.map(({ id }) => id),
          ))
      )
        addConflict(conflicts, "deployment_observation_conflict", a.reference, b.reference);
    }
  }
  return conflicts;
}

function deploymentFieldProblem(
  entries: Entry[],
  field: "buildReference" | "intent",
): Outcome | undefined {
  const claims = entries.filter(isAdmitted).map(({ deployment, reference }) => ({
    claim: deployment![field],
    reference,
  }));
  const known = claims.filter(({ claim }) => claim.value !== undefined);
  const first = known[0];
  if (!first) return undefined;
  // An observation UUID fixes the field even when a container sample or the referenced
  // build file is missing. Compare pinned declarations before looking up their targets.
  if (known.some(({ claim }) => !same(first.claim.value, claim.value))) {
    return conflictOutcome([
      {
        reason:
          field === "buildReference"
            ? "deployment_build_reference_conflict"
            : "deployment_intent_conflict",
        evidence: references(known.map(({ reference }) => reference)),
      },
    ]);
  }
  const problems = claims.flatMap(({ claim, reference }) =>
    claim.problem ? [{ ...problemOutcome(claim.problem), evidence: [reference] }] : [],
  );
  if (problems.length === 0) return undefined;
  return { ...select(problems), evidence: references(claims.map(({ reference }) => reference)) };
}

function executionProblem(scope: Scope, policy: VerificationPolicyV1): Outcome | undefined {
  const { candidate } = scope;
  if (!candidate.execution.value) return problemOutcome(candidate.execution.problem);
  if (!policy.evidenceSchemas.includes(executionSchema))
    return outcome("unavailable", "execution_schema_disallowed");
  if (policy.revoked?.executionObservationIds.includes(candidate.execution.value.observationId))
    return outcome("unavailable", "execution_evidence_revoked");
  return undefined;
}

function executionConflicts(scopes: Scope[], policy: Run["config"]) {
  const conflicts = new Map<Scope, Conflict[]>();
  if (!policy) return conflicts;
  const executions: RunningScope[] = [];
  for (const scope of scopes) {
    const { entry, candidate } = scope;
    if (
      entry.reference &&
      candidate.execution.value &&
      policy.artifactKinds.includes(candidate.execution.value.artifact.kind) &&
      !executionProblem(scope, policy)
    ) {
      executions.push({
        ...scope,
        execution: candidate.execution.value,
        reference: entry.reference,
      });
      conflicts.set(scope, []);
    }
  }
  const byGeneration = grouped(executions, ({ execution }) => execution.generation.id);
  const byObservation = grouped(executions, ({ execution }) => execution.observationId);
  for (const scope of conflicts.keys()) {
    const reference = scope.entry.reference!;
    const subject = scope.candidate.execution.value!;
    const found = conflicts.get(scope)!;
    for (const { execution, reference: other } of byGeneration.get(subject.generation.id) ?? []) {
      if (
        execution.artifact.id !== subject.artifact.id ||
        !same(execution.scope, subject.scope) ||
        (execution.createdAt !== null &&
          subject.createdAt !== null &&
          execution.createdAt !== subject.createdAt)
      )
        addConflict(found, "execution_generation_conflict", reference, other);
    }
    for (const { execution, reference: other } of byObservation.get(subject.observationId) ?? []) {
      const binding = (sample: Execution) => [
        sample.generation.id,
        sample.evidenceReferences[0].observationId,
        sample.observedAt,
      ];
      if (!same(binding(execution), binding(subject)))
        addConflict(found, "execution_observation_conflict", reference, other);
    }
  }
  return conflicts;
}

function linkBuild(
  scope: Scope,
  builds: Map<string, Entry[]>,
  attempts: Map<string, Conflict[]>,
): Outcome {
  const reference = scope.deployment.buildReference.value;
  if (!reference) return problemOutcome(scope.deployment.buildReference.problem);
  const supplied = builds.get(reference.evidence.digest) ?? [];
  const record = supplied.find((entry) => entry.reference);
  if (!record?.build || !record.reference)
    return supplied.length
      ? select(supplied.map(exclude))
      : outcome("unavailable", "referenced_build_evidence_missing");
  const { build, reference: buildEvidence } = record;
  const usingBuild = (state: AssessmentState, reason: string): Outcome => ({
    ...outcome(state, reason),
    evidence: [buildEvidence],
  });
  if (
    build.attemptId !== reference.attemptId ||
    build.engine.id !== reference.engine.id ||
    build.engine.context !== reference.engine.context ||
    !same(build.artifact, reference.artifact)
  )
    return usingBuild("invalid", "build_reference_mismatch");
  const conflicting = attempts.get(build.attemptId);
  if (conflicting?.length) return conflictOutcome(conflicting);
  const execution = scope.candidate.execution.value!;
  if (execution.engine.id !== build.engine.id)
    return usingBuild("unavailable", "build_engine_scope_mismatch");
  if (!build.artifact.platform.startsWith(`${execution.engine.os}/`))
    return usingBuild("unavailable", "unsupported_build_platform");
  if (build.observedAt > execution.observedAt)
    return usingBuild("invalid", "build_observed_after_execution_sample");
  const evidence = [record.reference, scope.entry.reference!];
  if (build.artifact.id !== execution.artifact.id)
    return conflictOutcome([{ reason: "build_execution_image_mismatch", evidence }]);
  return { ...outcome("corroborated", "build_execution_artifact_matched"), evidence };
}

function assessSample(
  scope: Scope,
  predicate: (typeof deploymentPredicates)[number],
  policy: VerificationPolicyV1,
  executionConflicts: Conflict[],
  builds: Map<string, Entry[]>,
  attempts: Map<string, Conflict[]>,
): Outcome {
  const { entry, deployment, candidate } = scope;
  if (!entry.reference) return exclude(entry);
  const evidence = [entry.reference];
  const local = (result: Outcome, facts?: Facts): Outcome => ({
    ...result,
    evidence: [...evidence, ...(result.evidence ?? [])],
    ...(facts && { facts }),
    limitations: [
      "historical_point_in_time",
      ...(deployment.complete ? [] : ["discovery_scope_incomplete"]),
    ],
  });
  if (!candidate.details.value) return local(problemOutcome(candidate.details.problem));
  const { actualArtifact, source, status } = candidate.details.value;
  const engine = deployment.engine!;
  const facts: Facts = {
    engineId: engine.id,
    scope: deployment.scope,
    observedAt: source!.observedAt,
  };
  if (!actualArtifact) {
    const executionDependent =
      predicate !== "deployment_artifact_observed" && predicate !== "deployment_intent_match";
    const issue = executionDependent && executionProblem(scope, policy);
    return local(issue || outcome("unavailable", "actual_image_unavailable"), facts);
  }
  if (!policy.artifactKinds.includes(actualArtifact.kind))
    return local(outcome("unavailable", "artifact_kind_disallowed"), facts);
  facts.artifact = actualArtifact;
  if (predicate === "deployment_artifact_observed") {
    const result = outcome("corroborated", "deployment_artifact_observed");
    if (status === null) result.reasons.push("container_status_unavailable");
    else if (status !== "running")
      result.reasons.push(
        ["created", "exited", "dead"].includes(status)
          ? "container_stopped"
          : "container_not_running",
      );
    else if (!executionProblem(scope, policy) && executionConflicts.length === 0)
      result.reasons.push("execution_observed");
    else result.reasons.push("execution_observation_unavailable");
    return local(result, facts);
  }
  if (predicate === "deployment_intent_match") {
    const intent = deployment.intent.value;
    if (intent === undefined) return local(problemOutcome(deployment.intent.problem), facts);
    if (intent === null) return local(outcome("unavailable", "deployment_intent_missing"), facts);
    const result: Outcome =
      intent.id === actualArtifact.id
        ? outcome("corroborated", "deployment_intent_matched")
        : conflictOutcome([{ reason: "deployment_intent_image_mismatch", evidence }]);
    return local(result, facts);
  }
  const issue = executionProblem(scope, policy);
  if (issue) return local(issue, facts);
  if (executionConflicts.length) return local(conflictOutcome(executionConflicts), facts);
  const execution = candidate.execution.value!;
  facts.generation = { id: execution.generation.id, startedAt: execution.startedAt };
  if (predicate === "execution_generation_consistency")
    return local(outcome("corroborated", "execution_generation_reconstructed"), facts);
  if (predicate === "build_execution_artifact_match")
    return local(linkBuild(scope, builds, attempts), facts);
  const result = checkRuntime(deployment.runtimeProfile, execution.runtime);
  if (result.state === "conflicting") {
    return local(
      {
        ...result,
        conflicts: result.reasons
          .filter(
            (reason) => reason === "runtime_startup_mismatch" || reason === "runtime_code_overlay",
          )
          .map((reason) => ({ reason, evidence })),
      },
      facts,
    );
  }
  return local(result, facts);
}

function candidateConflicts(
  scopes: Scope[],
  predicate: (typeof deploymentPredicates)[number],
  policy: Run["config"],
) {
  if (!policy) return [];
  const sources = scopes.filter(
    ({ entry, candidate }) => entry.reference && candidate.details.value,
  );
  const conflicts: Conflict[] = [];
  for (const [index, a] of sources.entries()) {
    for (const b of sources.slice(index + 1)) {
      const left = a.candidate.details.value!;
      const right = b.candidate.details.value!;
      const different = (x: unknown, y: unknown) => x !== null && y !== null && !same(x, y);
      const leftExecution = executionProblem(a, policy) ? undefined : a.candidate.execution.value;
      const rightExecution = executionProblem(b, policy) ? undefined : b.candidate.execution.value;
      const executionDependent =
        predicate !== "deployment_artifact_observed" && predicate !== "deployment_intent_match";
      if (
        !same(left.source, right.source) ||
        different(left.status, right.status) ||
        different(left.createdAt, right.createdAt) ||
        (policy.artifactKinds.length > 0 && different(left.actualArtifact, right.actualArtifact)) ||
        (executionDependent &&
          leftExecution &&
          rightExecution &&
          leftExecution.generation.id !== rightExecution.generation.id)
      )
        addConflict(
          conflicts,
          "deployment_container_conflict",
          a.entry.reference!,
          b.entry.reference!,
        );
      if (predicate === "runtime_profile_conformance" && leftExecution && rightExecution) {
        const x = checkRuntime(a.deployment.runtimeProfile, leftExecution.runtime);
        const y = checkRuntime(b.deployment.runtimeProfile, rightExecution.runtime);
        if (
          x.checks &&
          y.checks &&
          ((x.checks.startup !== "unavailable" &&
            y.checks.startup !== "unavailable" &&
            x.checks.startup !== y.checks.startup) ||
            (x.checks.executionConfig !== "unavailable" &&
              y.checks.executionConfig !== "unavailable" &&
              x.checks.executionConfig !== y.checks.executionConfig) ||
            (x.checks.mounts.state === "assessed" &&
              y.checks.mounts.state === "assessed" &&
              !same(x.checks.mounts, y.checks.mounts)))
        )
          addConflict(
            conflicts,
            "runtime_observation_conflict",
            a.entry.reference!,
            b.entry.reference!,
          );
      }
    }
  }
  return conflicts;
}

function select(results: Outcome[]): Outcome {
  const order: AssessmentState[] = [
    "conflicting",
    "corroborated",
    "invalid",
    "declared",
    "unavailable",
  ];
  for (const state of order) {
    const matching = results.filter((result) => result.state === state);
    const first = matching[0];
    if (first)
      return {
        ...first,
        reasons: matching.flatMap(({ reasons }) => reasons),
        evidence: matching.flatMap(({ evidence }) => evidence ?? []),
        conflicts: matching.flatMap(({ conflicts }) => conflicts ?? []),
        limitations: matching.flatMap(({ limitations }) => limitations ?? []),
      };
  }
  return outcome("unavailable", "subject_evidence_missing");
}

function assessment(
  subject: Subject,
  predicate: Predicate,
  policy: PolicyIdentity | null,
  result: Outcome,
): AssessmentV1 {
  const buildLimits = [
    "engine_local_image_only",
    "archive_bytes_and_reproducibility_not_established",
  ];
  const executionLimits = ["point_in_time_inspection", "compose_labels_checked_by_observer"];
  return {
    schemaVersion: "provenance-assessment-1.0.0",
    verifier,
    policy,
    subject,
    predicate,
    state: result.state,
    reasons: sorted(result.reasons),
    admittedEvidence: references(result.evidence ?? []),
    conflicts: unique(
      (result.conflicts ?? []).map(({ reason, evidence }) => ({
        reason,
        evidence: references(evidence),
      })),
      (conflict) => JSON.stringify(conflict),
    ),
    limitations: sorted([
      ...limitations,
      ...(subject.kind === "build_attempt" || predicate === "build_execution_artifact_match"
        ? buildLimits
        : []),
      ...(subject.kind === "deployment_container" ? executionLimits : []),
      ...(predicate === "deployment_intent_match" ? ["intent_is_operator_declared"] : []),
      ...(predicate === "runtime_profile_conformance"
        ? ["runtime_checks_are_redacted_summaries", "no_process_integrity_assurance"]
        : []),
      ...(result.limitations ?? []),
    ]),
    ...(result.facts && { facts: result.facts }),
  };
}

function auditScopes(
  entry: Entry,
  policy: Run["config"],
  conflicts: Conflict[],
  builds: Map<string, Entry[]>,
  attempts: Map<string, Conflict[]>,
): EvidenceAudit {
  const { audit, deployment } = entry;
  if (!deployment) return audit;
  const issues = [...deployment.issues];
  if (deployment.intent.problem) issues.push(deployment.intent.problem);
  if (deployment.buildReference.problem) issues.push(deployment.buildReference.problem);
  const scoped = deployment.containers.flatMap((candidate) => {
    const scope = { entry, deployment, candidate };
    const checks: Problem[] = [];
    if (candidate.details.problem) checks.push(candidate.details.problem);
    if (candidate.execution.problem) checks.push(candidate.execution.problem);
    else {
      const runtime = checkRuntime(deployment.runtimeProfile, candidate.execution.value.runtime);
      if (runtime.state === "invalid" || runtime.state === "unavailable")
        for (const reason of runtime.reasons) checks.push({ state: runtime.state, reason });
    }
    const excluded = policy && candidate.execution.value && executionProblem(scope, policy);
    for (const reason of excluded?.reasons ?? []) checks.push({ state: "unavailable", reason });
    if (
      entry.reference &&
      policy &&
      candidate.execution.value &&
      !excluded &&
      deployment.buildReference.value
    ) {
      const link = linkBuild(scope, builds, attempts);
      if (link.state === "invalid" || link.state === "unavailable" || link.state === "declared")
        for (const reason of link.reasons) checks.push({ state: link.state, reason });
    }
    return checks.map((issue) => ({ containerId: candidate.id, ...issue }));
  });
  const discovery =
    deployment.discovery.state === "unavailable"
      ? ["discovery_unavailable"]
      : !deployment.complete
        ? ["discovery_scope_incomplete"]
        : deployment.containers.length === 0
          ? ["no_matching_containers"]
          : [];
  return {
    ...audit,
    reasons: sorted([...audit.reasons, ...discovery]),
    issues: unique([...issues, ...scoped], (item) => JSON.stringify(item)),
    ...(conflicts.length > 0 && { conflicts }),
  };
}

/** Assess exact retained bytes under a separately supplied operator policy. */
export function verifyReleaseEvidence(
  evidence: readonly EvidenceInput[],
  policyInput?: unknown,
): VerificationReportV1 {
  const policy = configurePolicy(policyInput);
  const entries = unique(
    [
      ...evidence.map((input) => admitEvidence(input, policy)),
      ...(["build", "deployment"] as const)
        .filter((kind) => !evidence.some((item) => item.kind === kind))
        .map((kind) => missingEvidence(kind, policy)),
    ],
    ({ audit }) => JSON.stringify(audit),
  );
  const assessments: AssessmentV1[] = [];
  const attempts = grouped(
    entries.filter(({ audit }) => audit.kind === "build" && audit.id),
    ({ audit }) => audit.id!,
  );
  const byDigest = grouped(
    entries.filter(({ audit }) => audit.kind === "build" && (audit.expectedDigest || audit.digest)),
    ({ audit }) => audit.expectedDigest ?? audit.digest!,
  );
  const attemptConflicts = new Map<string, Conflict[]>();
  for (const [attemptId, group] of attempts) {
    const conflicts = buildConflicts(group);
    attemptConflicts.set(attemptId, conflicts);
    for (const predicate of buildPredicates) {
      const result = conflicts.length
        ? conflictOutcome(conflicts)
        : select(
            group.map((entry) => {
              if (!entry.reference || !entry.build) return exclude(entry);
              const { artifact, source, engine, observedAt } = entry.build;
              return {
                ...outcome(
                  "corroborated",
                  predicate === "build_record_integrity"
                    ? "build_record_consistent"
                    : "build_artifact_bound",
                ),
                evidence: [entry.reference],
                facts: { engineId: engine.id, artifact, source, observedAt },
              };
            }),
          );
      assessments.push(
        assessment({ kind: "build_attempt", attemptId }, predicate, policy.identity, result),
      );
    }
  }
  const deployments = grouped(
    entries.filter(({ deployment }) => deployment),
    ({ deployment }) => deployment!.observationId,
  );
  const envelopeProblems = new Map(
    [...deployments].map(([id, group]) => [
      id,
      {
        conflicts: deploymentHeaderConflicts(group),
        buildReference: deploymentFieldProblem(group, "buildReference"),
        intent: deploymentFieldProblem(group, "intent"),
      },
    ]),
  );
  const scopes = [...deployments.values()].flatMap((group) =>
    group.flatMap((entry) =>
      entry.deployment!.containers.map((candidate) => ({
        entry,
        deployment: entry.deployment!,
        candidate,
      })),
    ),
  );
  const executionIssues = executionConflicts(scopes, policy.config);
  const byDeployment = grouped(scopes, ({ deployment }) => deployment.observationId);
  for (const [observationId, samples] of byDeployment) {
    const envelope = envelopeProblems.get(observationId)!;
    for (const [containerId, group] of grouped(samples, ({ candidate }) => candidate.id)) {
      const subject = { kind: "deployment_container", observationId, containerId } as const;
      for (const predicate of deploymentPredicates) {
        const fieldProblem =
          predicate === "build_execution_artifact_match"
            ? envelope.buildReference
            : predicate === "deployment_intent_match"
              ? envelope.intent
              : undefined;
        const conflicts = [
          ...envelope.conflicts,
          ...(fieldProblem?.conflicts ?? []),
          ...candidateConflicts(group, predicate, policy.config),
        ];
        const result = conflicts.length
          ? conflictOutcome(conflicts)
          : (fieldProblem ??
            select(
              group.map((scope) =>
                policy.config
                  ? assessSample(
                      scope,
                      predicate,
                      policy.config,
                      executionIssues.get(scope) ?? [],
                      byDigest,
                      attemptConflicts,
                    )
                  : exclude(scope.entry),
              ),
            ));
        assessments.push(assessment(subject, predicate, policy.identity, result));
      }
    }
  }
  return {
    schemaVersion: "provenance-verification-report-1.0.0",
    verifier,
    policy: policy.identity,
    policyProblem: policy.problem,
    evidence: entries.map((entry) => {
      const envelope = entry.deployment && envelopeProblems.get(entry.deployment.observationId);
      const conflicts = envelope
        ? [
            ...envelope.conflicts,
            ...(envelope.buildReference?.conflicts ?? []),
            ...(envelope.intent?.conflicts ?? []),
          ].filter(({ evidence }) =>
            evidence.some(({ digest }) => digest === entry.reference?.digest),
          )
        : [];
      return auditScopes(entry, policy.config, conflicts, byDigest, attemptConflicts);
    }),
    assessments: unique(assessments, ({ subject, predicate }) =>
      JSON.stringify([subject, predicate]),
    ),
  };
}

export function assess(
  subject: Subject,
  predicate: Predicate,
  evidence: readonly EvidenceInput[],
  policyInput?: unknown,
): AssessmentV1 {
  let key: Subject;
  if (
    subject.kind === "build_attempt" &&
    uuid.safeParse(subject.attemptId).success &&
    buildPredicates.some((item) => item === predicate)
  )
    key = { kind: subject.kind, attemptId: subject.attemptId };
  else if (
    subject.kind === "deployment_container" &&
    uuid.safeParse(subject.observationId).success &&
    containerId.safeParse(subject.containerId).success &&
    deploymentPredicates.some((item) => item === predicate)
  )
    key = {
      kind: subject.kind,
      observationId: subject.observationId,
      containerId: subject.containerId,
    };
  else throw new TypeError("unsupported subject or predicate");
  const report = verifyReleaseEvidence(evidence, policyInput);
  return (
    report.assessments.find((item) => item.predicate === predicate && same(item.subject, key)) ??
    assessment(
      key,
      predicate,
      report.policy,
      outcome("unavailable", report.policyProblem ?? "subject_evidence_missing"),
    )
  );
}

import {
  buildSchema,
  deploymentSchema,
  digest,
  maxEvidenceBytes,
  policySchema,
  sha256,
  uuid,
  verificationPolicy,
  type EvidenceAudit,
  type EvidenceInput,
  type EvidenceKind,
  type EvidenceReference,
  type PolicyIdentity,
  type VerificationPolicyV1,
} from "./contract.ts";
import {
  fields,
  invalid,
  observationSchema,
  readBuild,
  readDeployment,
  unavailable,
  type Build,
  type Deployment,
} from "./observations.ts";

export type Entry = {
  audit: EvidenceAudit;
  build?: Build;
  deployment?: Deployment;
  reference?: EvidenceReference;
};

export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const sorted = (values: Iterable<string>) => [...new Set(values)].sort(compare);
export function unique<T>(values: Iterable<T>, key: (value: T) => string): T[] {
  const keyed = new Map([...values].map((value) => [key(value), value]));
  return [...keyed.keys()].sort(compare).map((id) => keyed.get(id)!);
}

export function parseJsonBytes(bytes: Uint8Array): unknown {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const value: unknown = JSON.parse(text);
  // JSON.parse accepts duplicate members. Reject those bytes so other readers cannot
  // interpret a different pin or observation field from the same retained file.
  const stack: (Set<string> | null)[] = [];
  for (const [token, name, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]/g)) {
    // The full token includes the colon for member names.
    if (token === "{") stack.push(new Set());
    else if (token === "[") stack.push(null);
    else if (token === "}" || token === "]") stack.pop();
    else if (name !== undefined && colon !== undefined) {
      const key: string = JSON.parse(name);
      const names = stack.at(-1);
      if (names?.has(key)) throw new SyntaxError("duplicate JSON member");
      names?.add(key);
    }
  }
  return value;
}

export function configurePolicy(input: unknown): {
  config: VerificationPolicyV1 | null;
  identity: PolicyIdentity | null;
  problem: string | null;
} {
  const parsed = verificationPolicy.safeParse(input);
  if (!parsed.success) {
    const schema = fields(input)["schemaVersion"];
    const problem =
      input === undefined
        ? "policy_missing"
        : typeof schema === "string" && schema !== policySchema
          ? "unsupported_policy_version"
          : "invalid_policy_configuration";
    return { config: null, identity: null, problem };
  }
  const config = parsed.data;
  const { schemaVersion, id, revision, revoked, pins, ...scope } = config;
  const normalized = {
    schemaVersion,
    id,
    revision,
    authority: scope.authority,
    repositories: sorted(scope.repositories),
    engineIds: sorted(scope.engineIds),
    evidenceSchemas: sorted(scope.evidenceSchemas),
    deploymentObservers: sorted(scope.deploymentObservers),
    artifactKinds: sorted(scope.artifactKinds),
    pins: unique(pins, ({ kind, digest }) => `${kind}:${digest}`),
    revoked: {
      digests: sorted(revoked?.digests ?? []),
      observations: unique(revoked?.observations ?? [], ({ kind, id }) => `${kind}:${id}`),
      executionObservationIds: sorted(revoked?.executionObservationIds ?? []),
    },
  };
  return {
    config,
    identity: { schemaVersion, id, revision, digest: sha256(JSON.stringify(normalized)) },
    problem: null,
  };
}

export const evidenceKey = ({ kind, digest }: Pick<EvidenceReference, "kind" | "digest">) =>
  `${kind}:${digest}`;

export function admitEvidence(
  input: EvidenceInput,
  policy: ReturnType<typeof configurePolicy>,
): Entry {
  const { kind, expectedDigest } = input;
  const audit: EvidenceAudit = { kind, state: "unavailable", reasons: [], issues: [] };
  const entry: Entry = { audit };
  const finish = (problem: { state: EvidenceAudit["state"]; reason: string }) => {
    audit.state = problem.state;
    audit.reasons = [problem.reason];
    return entry;
  };
  if (expectedDigest !== undefined) {
    if (!digest.safeParse(expectedDigest).success)
      return finish(invalid("invalid_expected_evidence_digest"));
    audit.expectedDigest = expectedDigest;
  }
  if ("readError" in input) {
    if (input.readError === "missing") return finish(unavailable(`${kind}_evidence_missing`));
    if (input.readError === "unreadable") return finish(unavailable("evidence_unreadable"));
    return finish(
      invalid(input.readError === "too_large" ? "evidence_too_large" : "evidence_not_regular"),
    );
  }
  const { bytes } = input;
  if (bytes.length > maxEvidenceBytes) return finish(invalid("evidence_too_large"));
  // Hash and parse the same private snapshot, including when a caller owns a shared buffer.
  const retained = new Uint8Array(bytes);
  audit.digest = sha256(retained);
  if (expectedDigest !== undefined && expectedDigest !== audit.digest)
    return finish(invalid("evidence_digest_mismatch"));
  let json: unknown;
  try {
    json = parseJsonBytes(retained);
  } catch {
    return finish(invalid("malformed_evidence_json"));
  }
  const record = fields(json);
  const schema = observationSchema(kind);
  const version = record["schemaVersion"];
  if (version === undefined || typeof version !== "string")
    return finish(invalid("invalid_evidence_schema"));
  if (version !== schema)
    return finish(
      version === buildSchema || version === deploymentSchema
        ? invalid("evidence_kind_mismatch")
        : unavailable("unsupported_evidence_schema"),
    );
  const id = uuid.safeParse(record[kind === "build" ? "attemptId" : "observationId"]);
  if (id.success) audit.id = id.data;
  if (kind === "build") {
    const result = readBuild(record);
    if (!result.value) return finish(result.problem);
    entry.build = result.value;
  } else {
    const result = readDeployment(record);
    if (!result.value) return finish(result.problem);
    entry.deployment = result.value;
  }
  const { config } = policy;
  if (!config) return finish(unavailable(policy.problem ?? "policy_missing"));
  if (
    config.revoked?.digests.includes(audit.digest) ||
    config.revoked?.observations.some((item) => item.kind === kind && item.id === audit.id)
  )
    return finish(unavailable("evidence_revoked"));
  if (!config.evidenceSchemas.includes(schema))
    return finish(unavailable("evidence_schema_disallowed"));
  if (!config.pins.some((pin) => pin.kind === kind && pin.digest === audit.digest))
    return finish({ state: "declared", reason: "evidence_pin_missing" });
  if (entry.build && !config.repositories.includes(entry.build.source.repository))
    return finish(unavailable("build_repository_disallowed"));
  if (entry.deployment && !config.deploymentObservers.includes("observe-deployment@1.0.0"))
    return finish(unavailable("deployment_observer_disallowed"));
  const engine = entry.build?.engine ?? entry.deployment?.engine;
  if (engine && !config.engineIds.includes(engine.id))
    return finish(unavailable("engine_disallowed"));
  if (entry.build && !config.artifactKinds.includes(entry.build.artifact.kind))
    return finish(unavailable("artifact_kind_disallowed"));
  entry.reference = {
    kind,
    digest: audit.digest,
    id: entry.build?.attemptId ?? entry.deployment!.observationId,
  };
  return finish({ state: "admitted", reason: "operator_policy_pin_matched" });
}

export function missingEvidence(kind: EvidenceKind, policy: ReturnType<typeof configurePolicy>) {
  return admitEvidence({ kind, readError: "missing" }, policy);
}

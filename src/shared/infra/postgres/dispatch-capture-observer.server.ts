import { createHash } from "node:crypto";
import { checkServerIdentity } from "node:tls";
import postgres from "postgres";
import { z } from "zod";
import { dispatchCapture } from "../../../entities/dispatch/capture-contract.ts";
import {
  compareCaptureRow,
  observedProjectionComparison,
} from "../../../entities/dispatch/capture-assessment.ts";
import {
  datasetProfile,
  dispatchDatasetDigest,
  rowObservationRecord,
  rowVersion,
  type DispatchDatasetV1,
  type DispatchReceiptV1,
  type DispatchRowObservationV1,
  type ObservedDispatchRow,
} from "../../../entities/dispatch/capture-evidence.ts";
import {
  canonicalDispatchProjection,
  dispatchLookupId,
  dispatchRowRef,
  dispatchSha256,
  dispatchTextDigest,
} from "../../../entities/dispatch/capture-projection.ts";

export type DispatchObserverDatabase = Pick<ReturnType<typeof postgres>, "begin">;
export type DispatchObserverRow = {
  id: string;
  source_id: string;
  created_at_utc: string;
  content_hash: string | null;
  rev: string;
  data: unknown;
};
export const maxDispatchObserverRowBytes = 1024 * 1024;
const documentShape = z.record(z.unknown());

export function inspectDispatchRow(
  row: DispatchObserverRow,
  dispatchId: string,
): ObservedDispatchRow {
  const found = { state: "found" as const, revision: row.rev };
  const parsed = documentShape.safeParse(row.data);
  if (!parsed.success)
    return { ...found, mirror: "unavailable", capture: { state: "unavailable" } };
  const d = parsed.data;
  const createdAt = d["createdAt"];
  const mirror =
    row.id === dispatchId &&
    d["id"] === row.id &&
    d["sourceId"] === row.source_id &&
    typeof createdAt === "string" &&
    `${createdAt.slice(0, -1)}000Z` === row.created_at_utc &&
    (d["contentHash"] ?? null) === row.content_hash
      ? "consistent"
      : "conflicting";
  if (!Object.hasOwn(d, "capture")) return { ...found, mirror, capture: { state: "missing" } };
  const capture = dispatchCapture.safeParse(d["capture"]);
  if (!capture.success) return { ...found, mirror, capture: { state: "invalid" } };
  let reconstructedDigest: string | null = null;
  let observedTextDigest: string | null = null;
  try {
    reconstructedDigest = dispatchSha256(canonicalDispatchProjection(d, capture.data));
  } catch {
    // The marker can still be compared if a projection input is unavailable or malformed.
  }
  try {
    if (typeof d["text"] === "string" && d["text"].length)
      observedTextDigest = dispatchTextDigest(d["text"]);
  } catch {
    // Replaying the declaration in the capture marker would not check the bytes.
  }
  const { captureId, epochId, attemptId, capturedAt, projectionDigest, originalTextDigest } =
    capture.data;
  return {
    ...found,
    mirror,
    capture: {
      state: "present",
      captureId,
      epochId,
      attemptId,
      capturedAt,
      projectionDigest,
      reconstructedDigest,
      declaredTextDigest: originalTextDigest,
      observedTextDigest,
    },
  };
}

export function pinnedPostgresTls(host: string, trust: { ca: string; certificate: string }) {
  return {
    ca: trust.ca,
    servername: host,
    rejectUnauthorized: true,
    checkServerIdentity(name: string, certificate: Parameters<typeof checkServerIdentity>[1]) {
      const error = checkServerIdentity(host, certificate);
      if (error) return error;
      const sha = createHash("sha256").update(certificate.raw).digest("hex");
      if (name !== host || `sha256:${sha}` !== trust.certificate)
        return new Error("PostgreSQL certificate pin mismatch");
      return undefined;
    },
  };
}

/** Opens only the explicitly enrolled TLS endpoint. No application database configuration. */
export function connectDispatchObserver(
  profileInput: DispatchDatasetV1,
  url: string,
  trust?: Parameters<typeof pinnedPostgresTls>[1],
) {
  const profile = datasetProfile.parse(profileInput);
  try {
    const parsed = new URL(url);
    if (
      !["postgres:", "postgresql:"].includes(parsed.protocol) ||
      parsed.hostname !== profile.host ||
      Number(parsed.port || 5432) !== profile.port ||
      decodeURIComponent(parsed.username) !== profile.role ||
      decodeURIComponent(parsed.pathname) !== `/${profile.database}` ||
      !parsed.password ||
      parsed.search ||
      parsed.hash
    )
      throw new Error();
    return postgres({
      host: profile.host,
      port: profile.port,
      database: profile.database,
      user: profile.role,
      password: decodeURIComponent(parsed.password),
      ssl: trust ? pinnedPostgresTls(profile.host, trust) : "verify-full",
      connect_timeout: 5,
      max: 1,
      fetch_types: false,
      debug: false,
      onnotice: () => {},
      connection: {
        application_name: "dispatch-capture-observer",
        search_path: "pg_catalog",
        default_transaction_read_only: true,
        statement_timeout: 5000,
        lock_timeout: 1000,
        idle_in_transaction_session_timeout: 5000,
      },
    });
  } catch {
    throw new Error("observer connection does not match enrolled TLS endpoint and role");
  }
}

export async function checkDispatchObserverScope(
  tx: postgres.TransactionSql,
  profile: DispatchDatasetV1,
  expectedServerVersion?: string,
) {
  const [mode] = await tx<{ transaction_read_only: string }[]>`show transaction_read_only`;
  if (mode?.transaction_read_only !== "on") return "read_only_unconfirmed";
  if (expectedServerVersion) {
    const [version] = await tx<{ server_version_num: string }[]>`show server_version_num`;
    if (version?.server_version_num !== expectedServerVersion) return "dataset_mismatch";
  }
  const [scope] = await tx<
    {
      cluster_id: string;
      database: string;
      role: string;
      login: string;
      disallowed_privilege: boolean | null;
    }[]
  >`
    select control.system_identifier::text as cluster_id,
      pg_catalog.current_database() as database, current_user::text as role, session_user::text as login,
      (r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolreplication or r.rolbypassrls
        or pg_catalog.has_schema_privilege('public', 'CREATE')
        or pg_catalog.has_table_privilege('public.dispatches', 'DELETE,TRUNCATE,TRIGGER')
        or pg_catalog.has_any_column_privilege('public.dispatches', 'INSERT,UPDATE,REFERENCES')) as disallowed_privilege
    from pg_catalog.pg_control_system() as control
    cross join pg_catalog.pg_roles as r where r.rolname = current_user`;
  if (
    scope?.cluster_id !== profile.clusterId ||
    scope.database !== profile.database ||
    scope.role !== profile.role ||
    scope.login !== profile.role
  )
    return "dataset_mismatch";
  return scope.disallowed_privilege === false ? null : "role_can_write";
}

export async function observeDispatchRow(
  db: DispatchObserverDatabase,
  target: {
    profile: DispatchDatasetV1;
    receipt: DispatchReceiptV1;
    receiptDigest: string;
    dispatchId: string;
  },
  now: () => Date = () => new Date(),
): Promise<DispatchRowObservationV1> {
  const { profile, receipt, receiptDigest } = target;
  const { captureId, epochId, rowRef } = receipt.event;
  const dispatchId = dispatchLookupId.parse(target.dispatchId);
  if (dispatchRowRef(dispatchId, captureId) !== rowRef)
    throw new Error("selector does not match receipt");
  let row: ObservedDispatchRow;
  try {
    row = await db.begin("read only", async (tx): Promise<ObservedDispatchRow> => {
      const restriction = await checkDispatchObserverScope(tx, profile);
      if (restriction) return { state: restriction };
      // The exact primary key is supplied privately. Bound payload transfer independently of the
      // row's processing/analysis size. No search of historical dispatches is needed.
      const [result] = await tx<DispatchObserverRow[]>`
        select id, source_id, content_hash, rev::text as rev,
          pg_catalog.to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_utc,
          case when pg_catalog.octet_length(data::text) <= ${maxDispatchObserverRowBytes} then data end as data
        from public.dispatches where id = ${dispatchId}`;
      return result ? inspectDispatchRow(result, dispatchId) : { state: "absent" };
    });
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    row = {
      state:
        code === "57014" || code === "55P03" || code === "CONNECT_TIMEOUT"
          ? "read_timeout"
          : "read_failed",
    };
  }
  const observation = {
    schemaVersion: rowVersion,
    authority: "operator_observation",
    observer: "dispatch-postgres-readonly@1.0.0",
    observedAt: now().toISOString(),
    datasetId: profile.id,
    datasetBinding: dispatchDatasetDigest(profile),
    receiptDigest,
    captureId,
    epochId,
    rowRef,
    row,
  } as const;
  return rowObservationRecord.parse({
    ...observation,
    projectionComparison: observedProjectionComparison(
      compareCaptureRow(receipt, observation).projection,
    ),
  });
}

import { postgresAnalytics } from "./postgres/analytics.server";
import type { BackendKind, StorageBackend } from "@/shared/contracts/backend";
import { createBackend, detectBackendKind } from "@/shared/infra/storage/backend.server";
import type { LedgerRepo } from "@/shared/contracts/ledger-repo";
import { createPostgresLedgerRepo } from "@/shared/infra/postgres/ledger-repo.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import type { TaskRunRepo } from "@/shared/contracts/task-run-repo";
import { createPostgresTaskRunRepo } from "@/shared/infra/postgres/task-run-repo.server";
import { nullTaskRunRepo } from "@/shared/infra/null-repos/taskRuns";
import type { SyncStateRepo } from "@/shared/contracts/sync-state-repo";
import { createPostgresSyncStateRepo } from "@/shared/infra/postgres/sync-state-repo.server";
import { nullSyncStateRepo } from "@/shared/infra/null-repos/syncState";
import type { SourceLogRepo } from "@/shared/contracts/source-log-repo";
import { createPostgresSourceLogRepo } from "@/shared/infra/postgres/source-log-repo.server";
import { nullSourceLogRepo } from "@/shared/infra/null-repos/sourceLog";
import type { SourceSyncRepo } from "@/shared/contracts/source-sync-repo";
import { createPostgresSourceSyncRepo } from "@/shared/infra/postgres/source-sync-repo.server";
import { nullSourceSyncRepo } from "@/shared/infra/null-repos/sourceSync";
import type { BriefingRepo } from "@/shared/contracts/briefing-repo";
import { createPostgresBriefingRepo } from "@/shared/infra/postgres/briefing-repo.server";
import { nullBriefingRepo } from "@/shared/infra/null-repos/briefing";
import type { RulesRepo } from "@/shared/contracts/rules-repo";
import { createPostgresRulesRepo } from "@/shared/infra/postgres/rules-repo.server";
import { nullRulesRepo } from "@/shared/infra/null-repos/rules";
import type { EvaluationRepo } from "@/shared/contracts/evaluation-repo";
import { createPostgresEvaluationRepo } from "@/shared/infra/postgres/evaluation-repo.server";
import { nullEvaluationRepo } from "@/shared/infra/null-repos/evaluation";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import { createPostgresVerificationRepo } from "@/shared/infra/postgres/verification-repo.server";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import type { SeedAuditReader } from "@/shared/contracts/evaluation-repo";
import { createPostgresSeedAuditReader } from "@/shared/infra/postgres/evaluation-repo-reports.server";
import { nullSeedAuditReader } from "@/shared/infra/null-repos/seedAudit";
import type { AuditRepo } from "@/shared/contracts/audit-repo";
import { createPostgresAuditRepo } from "@/shared/infra/postgres/audit-repo.server";
import { nullAuditRepo } from "@/shared/infra/null-repos/audit";
import type { CatalogActionRepo } from "@/shared/contracts/catalog-action-repo";
import { createPostgresCatalogActionRepo } from "@/shared/infra/postgres/catalog-action-repo.server";
import { nullCatalogActionRepo } from "@/shared/infra/null-repos/catalogActions";
import type { AiUsageRepo } from "@/shared/contracts/ai-usage-repo";
import { createPostgresAiUsageRepo } from "@/shared/infra/postgres/ai-usage-repo.server";
import { nullAiUsageRepo } from "@/shared/infra/null-repos/aiUsage";
import type { RecallRepo } from "@/shared/contracts/recall-repo";
import { createPostgresRecallRepo } from "@/shared/infra/postgres/recall-repo.server";
import { nullRecallRepo } from "@/shared/infra/null-repos/recall";
import type { EchoRepo } from "@/shared/contracts/echo-repo";
import { createPostgresEchoRepo } from "@/shared/infra/postgres/echo-repo.server";
import { nullEchoRepo } from "@/shared/infra/null-repos/echo";
import type { IncidentReadRepo } from "@/shared/contracts/incidents";
import { createPostgresIncidentReadRepo } from "@/shared/infra/postgres/incident-read-repo.server";
import { nullIncidentReadRepo } from "@/shared/infra/null-repos/incidents";
import type { RadarRepo } from "@/shared/contracts/radar";
import { createPostgresRadarRepo } from "@/shared/infra/postgres/radar-repo.server";
import { nullRadarRepo } from "@/shared/infra/null-repos/radar";
import type { ModelRouteRepo } from "@/shared/contracts/model-route-repo";
import { createPostgresModelRouteRepo } from "@/shared/infra/postgres/model-route-repo.server";
import { nullModelRouteRepo } from "@/shared/infra/null-repos/modelRoutes";
import type { MediaRepo } from "@/shared/contracts/media-store";
import { createPostgresMediaRepo } from "@/shared/infra/postgres/media-repo.server";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import type { PeopleFilterRepo } from "@/shared/contracts/people-filter-repo";
import { createPostgresPeopleFilterRepo } from "@/shared/infra/postgres/people-filter-repo.server";
import { nullPeopleFilterRepo } from "@/shared/infra/null-repos/peopleFilter";
import type { JunkFilterRepo } from "@/shared/contracts/junk-filter-repo";
import { createPostgresJunkFilterRepo } from "@/shared/infra/postgres/junk-filter-repo.server";
import { nullJunkFilterRepo } from "@/shared/infra/null-repos/junkFilter";
import type { KindCheckRepo } from "@/shared/contracts/kind-check-repo";
import { createPostgresKindCheckRepo } from "@/shared/infra/postgres/kind-check-repo.server";
import type { PictureHistoryRepo } from "@/shared/contracts/picture-history-repo";
import { nullPictureHistoryRepo } from "@/shared/infra/null-repos/pictureHistory";
import { createPostgresPictureHistoryRepo } from "@/shared/infra/postgres/picture-history-repo.server";
import { nullKindCheckRepo } from "@/shared/infra/null-repos/kindCheck";
import type { OpsRepo } from "@/shared/contracts/ops-repo";
import type { ProbeRepo } from "@/shared/contracts/probe-repo";
import { createPostgresProbeRepo } from "@/shared/infra/postgres/probe-repo.server";
import { nullProbeRepo } from "@/shared/infra/null-repos/probes";
import { createPostgresOpsRepo } from "@/shared/infra/postgres/ops-repo.server";
import { nullOpsRepo } from "@/shared/infra/null-repos/ops";
import type { WebSearch } from "@/shared/contracts/web-search";
import { createWebSearch } from "@/shared/infra/search/select.server";

/**
 * The server-side composition root, the counterpart of services.tsx for code that runs only on the
 * server (server functions, scheduled tasks). It is the one place that decides which adapter
 * implements each port: a SQL adapter when the backend has a database, a null adapter otherwise.
 * Domain modules call `serverServices()` and never import the database driver themselves.
 */
export interface ServerServices {
  analytics: import("@/shared/contracts/analytics").AnalyticsRepo | null;
  backend: StorageBackend;
  ledger: LedgerRepo;
  catalogActions: CatalogActionRepo;
  taskRuns: TaskRunRepo;
  syncState: SyncStateRepo;
  sourceLog: SourceLogRepo;
  sourceSync: SourceSyncRepo;
  briefing: BriefingRepo;
  rules: RulesRepo;
  evaluation: EvaluationRepo;
  verification: VerificationRepo;
  audit: AuditRepo;
  /** What each completed AI call cost, per purpose; measures only, never the ceiling. */
  aiUsage: AiUsageRepo;
  /** The recall measurement and its archive question. */
  recall: RecallRepo;
  /** The archive read the echo networks are counted from. */
  echo: EchoRepo;
  /** What the incident reader found in the posts it was shown. */
  incidentReads: IncidentReadRepo;
  /** What was reported when, recorded once per post, and each night's radar result. */
  radar: RadarRepo;
  /** The frozen seed set; only the seed measurement reads it. */
  seedAudit: SeedAuditReader;
  /** Which configured provider a tier tries first, as chosen by the model-route loop. */
  modelRoutes: ModelRouteRepo;
  /** What is recorded about each stored image; the bytes are in shared/infra/media. */
  media: MediaRepo;
  /** The people filter's versions, the numbers it judges a picture by, and what its runs cost. */
  peopleFilter: PeopleFilterRepo;
  junkFilter: JunkFilterRepo;
  kindCheck: KindCheckRepo;
  /** What the picture filters set aside per day, and what the second image model took. */
  pictureHistory: PictureHistoryRepo;
  /** Database ping and the backup service's run log. */
  ops: OpsRepo;
  /** Known-answer probe results (evaluation:probes). */
  probes: ProbeRepo;
  /** The web search provider the environment selects; the null adapter when none is set. */
  webSearch: WebSearch;
}

function build(kind: BackendKind): ServerServices {
  const backend = createBackend(kind);
  return backend.capabilities.sql
    ? {
        backend,
        analytics: postgresAnalytics,
        ledger: createPostgresLedgerRepo(),
        catalogActions: createPostgresCatalogActionRepo(),
        taskRuns: createPostgresTaskRunRepo(),
        syncState: createPostgresSyncStateRepo(),
        sourceLog: createPostgresSourceLogRepo(),
        sourceSync: createPostgresSourceSyncRepo(),
        briefing: createPostgresBriefingRepo(),
        rules: createPostgresRulesRepo(),
        evaluation: createPostgresEvaluationRepo(),
        verification: createPostgresVerificationRepo(),
        audit: createPostgresAuditRepo(),
        aiUsage: createPostgresAiUsageRepo(),
        recall: createPostgresRecallRepo(),
        echo: createPostgresEchoRepo(),
        incidentReads: createPostgresIncidentReadRepo(),
        radar: createPostgresRadarRepo(),
        seedAudit: createPostgresSeedAuditReader(),
        modelRoutes: createPostgresModelRouteRepo(),
        media: createPostgresMediaRepo(),
        peopleFilter: createPostgresPeopleFilterRepo(),
        junkFilter: createPostgresJunkFilterRepo(),
        kindCheck: createPostgresKindCheckRepo(),
        pictureHistory: createPostgresPictureHistoryRepo(),
        ops: createPostgresOpsRepo(),
        probes: createPostgresProbeRepo(),
        webSearch: createWebSearch(),
      }
    : {
        backend,
        analytics: null,
        ledger: nullLedgerRepo,
        catalogActions: nullCatalogActionRepo,
        taskRuns: nullTaskRunRepo,
        syncState: nullSyncStateRepo,
        sourceLog: nullSourceLogRepo,
        sourceSync: nullSourceSyncRepo,
        briefing: nullBriefingRepo,
        rules: nullRulesRepo,
        evaluation: nullEvaluationRepo,
        verification: nullVerificationRepo,
        audit: nullAuditRepo,
        aiUsage: nullAiUsageRepo,
        recall: nullRecallRepo,
        echo: nullEchoRepo,
        incidentReads: nullIncidentReadRepo,
        radar: nullRadarRepo,
        seedAudit: nullSeedAuditReader,
        modelRoutes: nullModelRouteRepo,
        media: nullMediaRepo,
        peopleFilter: nullPeopleFilterRepo,
        junkFilter: nullJunkFilterRepo,
        kindCheck: nullKindCheckRepo,
        pictureHistory: nullPictureHistoryRepo,
        ops: nullOpsRepo,
        probes: nullProbeRepo,
        webSearch: createWebSearch(),
      };
}

const built = new Map<BackendKind, ServerServices>();
let override: Partial<ServerServices> | null = null;

/**
 * The services for the backend the environment selects now. Resolved per call (a cheap env read,
 * then a cached instance per kind) so a test or a job that sets DATABASE_URL after import still
 * gets the right adapters.
 */
export function serverServices(): ServerServices {
  const kind = detectBackendKind();
  let services = built.get(kind);
  if (!services) {
    services = build(kind);
    built.set(kind, services);
  }
  return override ? { ...services, ...override } : services;
}

/** Test seam: replace some ports with fakes; pass null to restore the real adapters. */
export function setServerServices(partial: Partial<ServerServices> | null): void {
  override = partial;
}

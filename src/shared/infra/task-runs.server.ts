/**
 * Scheduled job runs: recording them, summarising each job's result and reading the history back.
 */

export type { TaskRunStatus, TaskTrigger } from "@/shared/contracts/task-run-repo";
export { recordTaskRun, type TaskOutcome } from "./task-run-record.server";
export {
  lastTaskStarts,
  listTaskStatus,
  type TaskRun,
  type TaskStatus,
} from "./task-run-status.server";
export {
  reviewOutcome,
  specKeyReviewOutcome,
  aliasesOutcome,
  mergesOutcome,
  splitsOutcome,
  briefsOutcome,
  briefingSummaryOutcome,
  familiesOutcome,
  retireOutcome,
  scopeOutcome,
  flightProfileOutcome,
  makerQuotesOutcome,
  taxonomyOutcome,
  duplicateJuryOutcome,
  entryKindOutcome,
} from "./task-outcomes-catalogue.server";
export {
  radarOutcome,
  ranOutcome,
  syncOutcome,
  externalOutcome,
  heartbeatOutcome,
  discoveryOutcome,
  gapsOutcome,
  mediaSweepOutcome,
  imageReviewOutcome,
  imageCopiesOutcome,
  junkFilterOutcome,
  peopleFilterOutcome,
  peopleFilterTrainingOutcome,
  imageReadingOutcome,
  incidentReadingOutcome,
  relevanceOutcome,
  healthOutcome,
  recallOutcome,
  notifyOutcome,
} from "./task-outcomes-sources.server";
export {
  probeOutcome,
  challengerOutcome,
  juryOutcome,
  routesOutcome,
  hintsOutcome,
  invariantsOutcome,
  shadowOutcome,
  entailmentOutcome,
  controlsOutcome,
  figureKindOutcome,
  rulesOutcome,
} from "./task-outcomes-checks.server";

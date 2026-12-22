-- A report merged into a system can be taken back only when its ledger row holds what it added
-- (`readings`, src/shared/infra/autonomy/catalog-decisions.server.ts). Rows from before that record,
-- and merges the pipeline makes at analysis, said they were reversible and were not. Only the flag
-- changes. Idempotent.
update autonomy_events set reversible = false
 where action = 'candidate_auto_merged' and reversible
   and not coalesce(after ? 'readings', false);

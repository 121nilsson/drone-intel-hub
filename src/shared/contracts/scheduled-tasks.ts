/**
 * The background jobs and when they run. One list: vite.config.ts builds Nitro's schedule from
 * it, and the evaluation page shows each job's status from it, so the two cannot disagree.
 * Cron fields are minute, hour, day of month, month, day of week, in the server's clock (UTC in
 * the container).
 */
export interface ScheduledTask {
  name: string;
  cron: string;
  label: string;
  /** When it runs, in words. */
  every: string;
  does: string;
  /**
   * The autonomy switch (AUTONOMY_SWITCHES in shared/infra/autonomy/switches.server.ts) that
   * turns this job's autonomous step off. A name only: this file is client-safe and must not
   * import the server module that defines the switches.
   */
  switch?: string;
}

export const SCHEDULED_TASKS: readonly ScheduledTask[] = [
  {
    name: "sources:sync",
    cron: "*/15 * * * *",
    label: "Source sync",
    every: "every 15 min",
    does: "Polls the monitored sources and ingests new reports. A run stops starting AI work after 8 min, so ticks never overlap.",
    switch: "autocorrect",
  },
  {
    name: "evaluation:shadow",
    cron: "35 * * * *",
    label: "Shadow scoring",
    every: "hourly at :35",
    does: "Scores shadow rules on newly ingested reports, and auto-activates the ones that meet the bar (unless RULES_AUTOPROMOTE=off).",
    switch: "rules_autopromote",
  },
  {
    name: "identity:aliases",
    cron: "20 * * * *",
    label: "Alias identity",
    every: "hourly at :20",
    does: "Approves a candidate alias when two independent sources tie it to the system and none to another, takes an approval back when the archive stops saying so (and re-reads the posts filed through it), at most five approvals a run. The same for variant relations (two independent sources say one system is a variant of another, none against), at most three a run. An analyst's verdict always outranks it.",
    switch: "identity_autoapply",
  },
  {
    name: "identity:review",
    cron: "7,22,37,52 * * * *",
    label: "System review",
    every: "every 15 min",
    does: "A model reads one system through every report that mentions it and proposes its aliases and relations, each with a verbatim quote that is checked against the post. Proposals only: an alias still needs the evidence gate. Counts against the daily token ceiling.",
    switch: "identity_review",
  },
  {
    name: "identity:merges",
    cron: "40 * * * *",
    label: "Merge identity",
    every: "hourly at :40",
    does: "Merges two entries as a redirect when a shared Wikidata item, two independent sources stating the names equivalent, or a verified alias shows them to be one system, and no hard block applies (an active relation, a different-systems mark, a numbered sibling, a bare base and a numbered model of it, well-sourced figures far apart that no report equating the names outweighs, an analyst's rejection). At most one cautioned merge a run, and the cap grows with the merges that survived a daily recheck. A merge is withdrawn when its reason stops holding, its ledger event says why, and the posts filed under it since are re-read. An analyst's undo rejects the pair for good.",
    switch: "identity_merge",
  },
  {
    name: "identity:splits",
    cron: "47 * * * *",
    label: "Split identity",
    every: "hourly at :47",
    does: "Splits a name form off an entry when two independent sources state it is a variant of that entry, none contradict it, and figures were filed under the entry through that name. The name becomes its own entry with a variant relation, and the posts filed through it are re-read so their figures move there. Rechecked daily: a split whose evidence is gone is redirected back into its parent and the name returned. An analyst who merges a split back rejects it for good. The cap grows with the splits that survived.",
    switch: "identity_split",
  },
  {
    name: "identity:families",
    cron: "5 2 * * *",
    label: "Family classes",
    every: "daily 02:05",
    does: 'Classes an entry a family (an umbrella over its variants) when two or more entries are its verified variants, it has few well-sourced figures of its own, its name carries no numbered designation, and two independent sources use the name generically ("Lancets", "Shahed-type drones"). Rechecked daily: a class whose evidence is gone is withdrawn. An analyst who sets or clears the class owns it. The cap grows with the classes that survived.',
    switch: "identity_family",
  },
  {
    name: "identity:jury",
    cron: "40 5 * * *",
    label: "AI brake on identity decisions",
    every: "daily 05:40",
    does: "Two AI readers from different model families each read, blind, up to ten applied identity decisions (cautioned merges first, then a daily draw) and ten hard controls whose answer is known (numbered siblings, entries an analyst marked different, aliases and merges an analyst confirmed). A reader votes only once its control error is under 10 % at 95 % confidence. When both voting readers say a decision was wrong, each quoting the reports, it is withdrawn through its loop's own withdrawal and counts as a reversal. It never lets a loop act. Spends from the verifier's daily token ceiling.",
    switch: "identity_jury",
  },
  {
    name: "identity:invariants",
    cron: "30 2 * * *",
    label: "Catalogue invariants and breaker",
    every: "daily 02:30",
    does: "Checks the catalogue for what must stay true (a verified alias in one identity group, no relation cycle or second family, no different-systems pair or variant link inside a merge group, no origin without a supporting report, no automatic family without two variants) and takes back the autonomous decision that made a violation possible, through its loop's own withdrawal. When a category's reversal rate has paused it, also takes back what it applied in the last day. At most twenty withdrawals for violations a night. An analyst's decision is never taken back, and a violation nobody's decision explains is only reported.",
    switch: "identity_invariants",
  },
  {
    name: "spec-keys:review",
    cron: "12,42 * * * *",
    label: "Spec key review",
    every: "every 30 min",
    does: "A model reads twenty spec keys nothing maps yet and says which measurement each is. A reading is applied only when the data bears it out (the claims carry the measurement's unit, the key or the quotes name it), at most five a run, and the identity job's re-check takes it back when the data stops saying so. A key a reader calls the measurement itself is put to a different reader on a later run and folded into the plain figure when both agree and no entry shows two figures. Counts against the daily token ceiling.",
    switch: "spec_key_review",
  },
  {
    name: "verification:run",
    cron: "50 * * * *",
    label: "Claim verification",
    every: "hourly at :50",
    does: "Checks claims against their posts over the whole archive: new claims, claims a verifier upgrade has to re-check, and claims linked back to a post. Rewrites only what changed.",
  },
  {
    name: "verification:ai",
    cron: "55 * * * *",
    label: "Second reader",
    every: "hourly at :55",
    does: "An independent model checks the claims the deterministic checks left uncertain, and every audited claim, within the daily token ceiling. Measured only: no claim changes state.",
    switch: "ai_verifier",
  },
  {
    name: "verification:controls",
    cron: "25 * * * *",
    label: "Verifier controls",
    every: "hourly at :25",
    does: "Shows the second reader claims that are wrong by construction (a verified figure changed to one its post does not contain) and records its answers, within the same daily token ceiling. Measures how often it says supported when it should not. Changes no claim.",
    switch: "ai_verifier",
  },
  {
    name: "evaluation:run",
    cron: "15 3 * * *",
    label: "Heuristic evaluation",
    every: "daily 03:15",
    does: "Evaluates the heuristic on a sample and saves the report behind the trend charts.",
  },
  {
    name: "evaluation:health",
    cron: "45 3 * * *",
    label: "Health check",
    every: "daily 03:45",
    does: "Compares the latest evaluation with earlier ones and raises an alert on a regression.",
  },
  {
    name: "evaluation:rules",
    cron: "15 4 * * *",
    label: "Rule supervision and mining",
    every: "daily 04:15",
    does: "Circuit breaker over recently activated rules, then returns rules quarantined a week ago to shadow for another chance, then mines new rule hypotheses and sandboxes them.",
    switch: "rule_probation",
  },
];

/**
 * The on/off switches of the autonomous loops, one definition each. Every loop asks
 * `autonomySwitchEnabled(name)` rather than reading its environment variable itself, so the
 * reading rule is the same everywhere: a switch is on unless its variable is "off", ignoring case
 * and surrounding spaces. An unset or empty variable keeps the default, which is on.
 *
 * Why one rule: the three loops used to read their variables differently (one case-sensitive,
 * one not), so the same "off" could disable one loop and silently leave another running.
 *
 * Names are the keys the scheduled-task list refers to (`ScheduledTask.switch`), so the job
 * table and the code cannot drift apart without a test failing.
 */
export const AUTONOMY_SWITCHES = {
  rules_autopromote: {
    env: "RULES_AUTOPROMOTE",
    default: true,
    description:
      "Lets a sandboxed rule that meets the promotion bar become active without an analyst. Off keeps every rule in shadow.",
  },
  autocorrect: {
    env: "AUTOCORRECT",
    default: true,
    description:
      "Lets the corrector apply its findings: a unit slip that two or more independent outlets expose, and a figure the physical bounds expose. A kind analysts distrust is never applied. Every apply and withdrawal is written to the ledger. Off keeps every finding a proposal, and takes back the ones already applied on the next sync.",
  },
  rule_probation: {
    env: "RULE_PROBATION",
    default: true,
    description:
      "Returns a quarantined generated rule to shadow after seven days, so it can earn promotion again. Off leaves every quarantine in place until an analyst acts.",
  },
  rule_replay: {
    env: "RULE_REPLAY",
    default: true,
    description:
      "Hands the posts a quarantined rule shaped back to the pipeline, to be read again without it. Off leaves those posts' claims in place until an analyst or a later re-analysis changes them.",
  },
  source_probe: {
    env: "SOURCE_PROBE",
    default: true,
    description:
      "Fetches a system-disabled source once a week, and turns it back on when it returns posts. Off leaves every system-disabled source off until an analyst re-enables it.",
  },
  identity_autoapply: {
    env: "IDENTITY_AUTOAPPLY",
    default: true,
    description:
      "Lets the identity loop approve a candidate alias that two independent sources tie to the system and none to another, and a variant relation that two independent sources state and none contradicts, and take either back when the archive stops saying so. Every apply and withdrawal is written to the ledger. Off leaves every alias candidate for an analyst.",
  },
  identity_merge: {
    env: "IDENTITY_MERGE",
    default: true,
    description:
      "Lets the identity loop merge two entries that the reports or the catalogue show to be one system (a shared Wikidata item, two independent sources stating the names equivalent, or a verified alias), as a redirect that an analyst or the loop's own recheck can undo. Hard blocks (a relation, a different-systems mark, a differing number, an analyst's rejection) always refuse. Every merge and withdrawal is written to the ledger. Off leaves every merge to an analyst.",
  },
  identity_split: {
    env: "IDENTITY_SPLIT",
    default: true,
    description:
      "Lets the identity loop split a name form off an entry when two independent sources state it is a variant of that entry and none contradict it, and figures were filed under the entry through that name: the name becomes its own entry, a variant of the parent, and its posts are re-read so their figures file there. A withdrawal redirects the new entry back into the parent and returns the name; an analyst merging it back rejects that split for good. Every split and withdrawal is written to the ledger. Off leaves every split to an analyst.",
  },
  identity_family: {
    env: "IDENTITY_FAMILY",
    default: true,
    description:
      "Lets the identity loop class an entry a family (an umbrella over its variants) when two or more entries are its verified variants, it has few well-sourced figures of its own, its name carries no numbered designation, and two independent sources use the name generically. Rechecked daily and withdrawn when that stops holding. An analyst who sets or clears the class owns it. Every class and withdrawal is written to the ledger. Off leaves every class to an analyst.",
  },
  identity_jury: {
    env: "IDENTITY_JURY",
    default: true,
    description:
      "Lets the daily AI brake read a sample of applied identity decisions (merges, splits, aliases, variant relations) with two readers from different model families, blind, alongside hard controls whose answer is known. A decision is withdrawn through its loop's own withdrawal only when both readers have earned a vote on the controls and both say it was wrong, each quoting the reports. It never lets a loop act. Off reads nothing and withdraws nothing.",
  },
  identity_invariants: {
    env: "IDENTITY_INVARIANTS",
    default: true,
    description:
      "Lets the nightly catalogue check take back an autonomous identity decision (an alias, a variant relation, a merge, an origin fill or a spec-key mapping) that breaks an invariant or belongs to a category whose reversal rate has paused it, through that loop's own withdrawal. It never touches an analyst's decision. Every withdrawal is written to the ledger. Off leaves violations unreported and every decision in place.",
  },
  identity_review: {
    env: "IDENTITY_REVIEW",
    default: true,
    description:
      "Lets a model read one system through its reports every few minutes and propose aliases and relations, each with a verbatim quote. It decides nothing: an alias still needs the evidence gate. Off stops the reading and its token spend.",
  },
  spec_key_healing: {
    env: "SPEC_KEY_HEALING",
    default: true,
    description:
      "Lets the identity loop map a spec key the rules do not know onto the measurement it is a spelling variant of, when its claims agree with that measurement's unit, and take the mapping back when they stop. Every mapping and withdrawal is written to the ledger. Off leaves every such key on its own.",
  },
  spec_key_review: {
    env: "SPEC_KEY_REVIEW",
    default: true,
    description:
      "Lets a model read a batch of spec keys nothing maps yet and say which measurement each is. The answer is applied only when the data bears it out (the claims carry the measurement's unit and the key or the quotes name it), at most five a run, and is taken back when the data stops saying so. Every mapping is written to the ledger. Off stops the reading and its token spend.",
  },
  ai_verifier: {
    env: "AI_VERIFIER",
    default: true,
    description:
      "Runs the second reader that checks the claims the deterministic checks left uncertain. Off stops new readings; votes already earned stay under AI_VERIFIER_VOTE.",
  },
  ai_verifier_vote: {
    env: "AI_VERIFIER_VOTE",
    default: true,
    description:
      "Lets the second reader's \"supported\" confirm a claim the deterministic checks left uncertain, in the attribute families and languages where its injected controls keep false supports within 5 %. Re-stamped every verification:ai run, so a stratum that drifts over budget loses its votes. Off takes every vote back on the next run. Every vote that changes a claim's grade is written to the ledger.",
  },
} as const;

export type AutonomySwitchName = keyof typeof AUTONOMY_SWITCHES;

export const AUTONOMY_SWITCH_NAMES = Object.keys(AUTONOMY_SWITCHES) as AutonomySwitchName[];

/** Instrumentation within sources:sync. Explicit opt-in; it does not switch the loop itself. */
export function dispatchCaptureEnabled(): boolean {
  return process.env["DISPATCH_CAPTURE"] === "on";
}

/** Opt-in metadata for analysis of rows already enrolled by scheduled dispatch capture. */
export function dispatchClaimLineageEnabled(): boolean {
  return process.env["DISPATCH_CLAIM_LINEAGE"] === "on";
}

/**
 * What the catalogue repair does after a sync: `on` writes, `off` skips it, anything else
 * (unset included) previews: the same report, nothing written. Three states, so it is not one of
 * the on/off switches above; it is still defined here and read nowhere else.
 */
export type CatalogRepairMode = "preview" | "on" | "off";

export function catalogRepairMode(): CatalogRepairMode {
  const mode = process.env["CATALOG_REPAIR"]?.toLowerCase();
  return mode === "on" || mode === "off" ? mode : "preview";
}

/** Whether the named loop switch is on, read from its environment variable at call time. */
export function autonomySwitchEnabled(name: AutonomySwitchName): boolean {
  const definition = AUTONOMY_SWITCHES[name];
  const raw = process.env[definition.env];
  if (raw === undefined || raw.trim() === "") return definition.default;
  return raw.trim().toLowerCase() !== "off";
}

/**
 * How the day's output tokens of a provider account with a weekly quota are divided between the
 * loops that spend them. The shares are percent of the day's allowance, weighted the way the quota
 * is, and are enforced where every call is admitted (postgres/ai-budget.server.ts): a loop that has
 * used its share is refused that provider until the account's next budget day, and a free provider
 * goes on reading for it. Input has no share: the quota is ten times the output's and 5 % of it was
 * used in the week the shares were set.
 *
 * The shares follow what each loop used in the 21 hours to 2026-12-23 18:35 UTC, calls that timed
 * out counted at their reservation, with three exceptions: identity had 18 % and nine usable
 * answers in 107 calls, so its share holds that waste down; new incident posts had stopped at
 * a ceiling of their own; briefs were switched off.
 *
 * Changed 2026-12-29: the readers went from 11 to 16 and the incident archive from 7 to 2. The second
 * reader now reads every verified claim too, and 1,648 waited; it reads them only within half the
 * readers' share. The archive reading had made no call since 2026-12-26 and keeps a little in case.
 */
export interface LoopShare {
  id: string;
  name: string;
  /** The purposes (AI_PURPOSES) whose calls count towards the share. */
  purposes: readonly string[];
  percent: number;
  /** What happens when the share is used, for the Operations page. */
  stops: string;
}

/** Why a run stopped when a call was refused for this and no other provider answered. */
export const SHARE_SPENT = "its share of the day's output tokens is used";

const NEXT_PROVIDER = "Its calls go to the next provider";

export const LOOP_SHARES = [
  {
    id: "extraction",
    name: "Extraction",
    purposes: ["extraction_tier1", "extraction_tier2", "requote"],
    percent: 44,
    stops: `${NEXT_PROVIDER}; posts wait when none answers.`,
  },
  {
    id: "triage",
    name: "Adjudication and contradictions",
    purposes: ["adjudication", "evaluation_adjudication", "contradiction"],
    percent: 11,
    stops: `${NEXT_PROVIDER}; names wait in the Queue when none answers.`,
  },
  {
    id: "readers",
    name: "Second reader and its checks",
    purposes: [
      "entailment",
      "controls",
      "challenge",
      "jury",
      "relevance",
      "spec_key",
      "figure_kind",
    ],
    percent: 16,
    stops: `${NEXT_PROVIDER}; the jury, whose models are fixed, waits.`,
  },
  {
    id: "images",
    name: "Image reading",
    purposes: ["image_read", "image_controls", "image_review"],
    percent: 9,
    stops: "No further picture is read; the stored pictures are not affected.",
  },
  {
    id: "incidents_archive",
    name: "Incident reading, archive",
    purposes: ["incident_backfill"],
    percent: 2,
    stops: "No further post older than two days is read for incidents.",
  },
  {
    id: "incidents",
    name: "Incident reading, new posts",
    purposes: ["incident_read"],
    percent: 5,
    stops: "No further new post is read for incidents.",
  },
  {
    id: "identity",
    name: "System review",
    purposes: ["identity"],
    percent: 5,
    stops: `${NEXT_PROVIDER}; the review of names waits when none answers.`,
  },
  {
    id: "procurement",
    name: "Procurement",
    purposes: ["procurement"],
    percent: 3,
    stops: `${NEXT_PROVIDER}.`,
  },
  {
    id: "briefs",
    name: "Briefs, briefing and translation",
    purposes: ["dossier_brief", "briefing", "translate"],
    percent: 3,
    stops:
      "No new dossier brief is written; a briefing or a translation goes to the next provider.",
  },
  {
    id: "probes",
    name: "Known-answer probes",
    purposes: ["probe"],
    percent: 2,
    stops: "No further probe is run; the pipeline and the readers are not affected.",
  },
] as const satisfies readonly LoopShare[];

export type LoopId = (typeof LOOP_SHARES)[number]["id"];

export const loopShare = (id: LoopId): LoopShare => LOOP_SHARES.find((l) => l.id === id)!;

/** The loop a call counts towards; none for a call without a stated purpose. */
export const loopOf = (purpose: string): LoopShare | undefined =>
  LOOP_SHARES.find((l) => (l.purposes as readonly string[]).includes(purpose));

/** What a loop may use of a day's allowance. */
export const shareOf = (allowance: number, percent: number) =>
  Math.floor((allowance * percent) / 100);

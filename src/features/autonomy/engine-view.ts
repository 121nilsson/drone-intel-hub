import type { NotifyStatus } from "@/shared/infra/notify/feed.functions";
import type { CostReport } from "@/shared/contracts/cost-report";
import type { OpsStatus } from "@/shared/contracts/ops-report";
import type { SwitchesReport } from "@/shared/contracts/switches-report";
import type { TaskStatus } from "@/shared/infra/task-runs.server";
import { jobBroken } from "@/shared/ui/use-job-status";
import { ceilingSentence, nearCeilings, unreadCeilings } from "./ceilings";
import type { SourceStanding } from "./source-standing";

/**
 * What the Engine health page says about whether the engine runs: the things worth a look, worst
 * first, each with the place that holds the detail. Read from the same answers as the Operations
 * page. Pure.
 */

export interface LookItem {
  id: string;
  /** A sentence without its full stop. */
  text: string;
  /** What it leads to, when that is not plain from the text. */
  note?: string;
  tone: "danger" | "warning" | "muted";
  to: "/operations" | "/sources";
  hash?: string;
}

/** Null: not read yet. An error: it could not be read, and the page says so. */
export interface EngineReadings {
  jobs: TaskStatus[] | null;
  switches: SwitchesReport | null;
  cost: CostReport | null;
  ops: OpsStatus | null;
  notify: NotifyStatus | null;
  sources: SourceStanding;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Up to three names, and how many more. */
const names = (list: readonly string[]) =>
  list.length <= 3 ? list.join(", ") : `${list.slice(0, 3).join(", ")} and ${list.length - 3} more`;

const TONE = { danger: 0, warning: 1, muted: 2 } as const;

export function thingsToLookAt(r: EngineReadings): LookItem[] {
  const items: LookItem[] = [];
  const add = (i: LookItem) => items.push(i);

  if (r.ops && !r.ops.health.ok)
    add({
      id: "database",
      text: "The database does not answer",
      tone: "danger",
      to: "/operations",
      hash: "backups",
    });

  const broken = r.jobs?.filter(jobBroken) ?? [];
  if (broken.length)
    add({
      id: "jobs",
      text: `${plural(broken.length, "job")} failed or did not run on time`,
      note: names(broken.map((t) => t.label)),
      tone: "danger",
      to: "/operations",
      hash: "jobs",
    });
  const alerted = r.jobs?.filter((t) => !jobBroken(t) && t.last?.status === "alert") ?? [];
  if (alerted.length)
    add({
      id: "job-alerts",
      text: `${plural(alerted.length, "job")} ran and raised an alert`,
      note: names(alerted.map((t) => t.label)),
      tone: "warning",
      to: "/operations",
      hash: "jobs",
    });

  const backups = r.ops?.health.db === "none" ? undefined : r.ops?.backups;
  if (backups?.unavailable)
    add({
      id: "backups",
      text: "The backup runs could not be read",
      tone: "warning",
      to: "/operations",
      hash: "backups",
    });
  else if (backups && !["ok", "running"].includes(backups.standing.state))
    add({
      id: "backups",
      text: backups.standing.sentence.replace(/\.$/, ""),
      tone: backups.standing.state === "none" ? "warning" : "danger",
      to: "/operations",
      hash: "backups",
    });

  for (const u of nearCeilings(r.cost?.ceilings ?? []))
    add({
      id: `ceiling:${u.id}`,
      text: ceilingSentence(u),
      note: u.stops,
      tone: u.share >= 1 ? "danger" : "warning",
      to: "/operations",
      hash: "ceilings",
    });
  const unread = unreadCeilings(r.cost?.ceilings ?? []);
  if (unread)
    add({
      id: "ceilings-unread",
      text: `${plural(unread, "daily ceiling")} could not be read`,
      tone: "warning",
      to: "/operations",
      hash: "ceilings",
    });

  const { failing, off, offBySystem } = r.sources;
  if (failing || offBySystem)
    add({
      id: "sources",
      text: [
        failing && `${plural(failing, "source")} failed at the last fetch`,
        offBySystem && `${plural(offBySystem, "source")} turned off by the system`,
      ]
        .filter(Boolean)
        .join(", "),
      ...(off > offBySystem ? { note: `${plural(off, "source")} off in all` } : {}),
      tone: "warning",
      to: "/sources",
    });

  const offSwitches =
    r.switches?.switches.filter((s) => !s.on && s.button?.offBecause !== "unreadable") ?? [];
  if (offSwitches.length)
    add({
      id: "switches",
      text: `${plural(offSwitches.length, "switch", "switches")} off`,
      note: names(offSwitches.map((s) => s.name)),
      tone: "muted",
      to: "/operations",
      hash: "switches",
    });

  if (r.notify && !r.notify.webhookConfigured)
    add({
      id: "webhook",
      text: "No webhook is set, so nothing outside this app says when a backup or a job fails",
      tone: "muted",
      to: "/operations",
      hash: "backups",
    });

  return items.sort((a, b) => TONE[a.tone] - TONE[b.tone]);
}

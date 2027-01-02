import {
  buildDigest,
  digestKey,
  planNotifications,
  type SentKind,
  type SentRecord,
} from "@/entities/ops/notify-plan";
import {
  notableAlerts,
  notableRecords,
  unreadSources,
  type NotableEvent,
  type NotableInput,
  type NotableItem,
} from "@/entities/ops/notable";
import {
  AUTONOMY_EVENT_KINDS,
  HEARTBEAT_EVENT_KINDS,
  type AutonomyEventKind,
} from "@/shared/contracts/verification";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { notifyEnv, type NotifyEnv } from "./env.server";
import { readNotableInput, WITHDRAWAL_TABLE } from "./notable.server";
import { postWebhook, type WebhookPayload, type WebhookResult } from "./webhook.server";

/**
 * The hourly notifier: tells the operator's webhook what needs a person (each alert once, again at
 * most once a day while it stands, "resolved" when it clears, which a source that cannot be read does
 * not show) and, once a day after 06:00 UTC, what the system decided. What was sent is a `notification_sent` ledger event, read back on every run,
 * so a restart sends nothing twice. A send that fails records nothing and is tried again next run.
 * Nothing here changes the catalogue.
 */

const SENT_READ = 1000;
const DIGEST_EVENTS_READ = 2000;
const LEDGER_ACTOR = "notify";

export interface NotifyDeps {
  switchOn: () => boolean;
  env: () => NotifyEnv;
  now: () => Date;
  fetchImpl: typeof fetch;
  readInput: (now: Date) => Promise<NotableInput>;
  readSent: () => Promise<SentRecord[]>;
  /** Decision events of the last day, any kind but heartbeats and the notifier's own. */
  readDecisions: (since: Date) => Promise<NotableEvent[]>;
  /** True when the send was written to the ledger. */
  recordSent: (r: SentRecord, reason: string) => Promise<boolean>;
}

export interface NotifyResult {
  ran: boolean;
  reason: string;
  alertsSent: number;
  resolvedSent: number;
  digestSent: boolean;
  failed: string[];
}

const NOT_RUN = (reason: string): NotifyResult => ({
  ran: false,
  reason,
  alertsSent: 0,
  resolvedSent: 0,
  digestSent: false,
  failed: [],
});

const DECISION_KINDS = AUTONOMY_EVENT_KINDS.filter(
  (k) => k !== "notification_sent" && !(HEARTBEAT_EVENT_KINDS as readonly string[]).includes(k),
);

export function defaultNotifyDeps(): NotifyDeps {
  return {
    switchOn: () => autonomySwitchEnabled("notify"),
    env: notifyEnv,
    now: () => new Date(),
    fetchImpl: fetch,
    readInput: readNotableInput,
    readSent: async () => {
      const events = await serverServices().ledger.byActions(["notification_sent"], SENT_READ);
      return events.flatMap((e): SentRecord[] => {
        const kind = e.verdict;
        if (kind !== "alert" && kind !== "resolved" && kind !== "digest") return [];
        const title = (e.after as { title?: unknown } | undefined)?.title;
        return [
          { key: e.targetId, kind, at: e.at, ...(typeof title === "string" ? { title } : {}) },
        ];
      });
    },
    readDecisions: async (since) => {
      const events = await serverServices().ledger.byActions(
        DECISION_KINDS as AutonomyEventKind[],
        DIGEST_EVENTS_READ,
      );
      return events.filter((e) => Date.parse(e.at) >= since.getTime());
    },
    recordSent: async (r, reason) =>
      (await recordAutonomyEvent({
        action: "notification_sent",
        actor: LEDGER_ACTOR,
        actorKind: "system",
        targetCollection: "notifications",
        targetId: r.key,
        verdict: r.kind,
        after: { title: r.title ?? r.key },
        reason,
        reversible: false,
      })) !== null,
  };
}

const absolute = (base: string | undefined, path: string) => (base ? `${base}${path}` : path);

const itemPayload = (i: NotableItem, base: string | undefined) => ({
  id: i.id,
  at: i.at,
  title: i.title,
  summary: i.summary,
  link: absolute(base, i.link),
});

export function alertPayload(
  alerts: readonly NotableItem[],
  resolved: readonly { key: string; title: string }[],
  base: string | undefined,
): WebhookPayload {
  const lines: string[] = [];
  if (alerts.length) {
    lines.push(`${alerts.length} alert(s) need attention:`);
    for (const a of alerts) lines.push(`- ${a.title}: ${a.summary} ${absolute(base, a.link)}`);
  }
  for (const r of resolved) lines.push(`Resolved: ${r.title}`);
  const title = alerts.length
    ? alerts.length === 1
      ? alerts[0]!.title
      : `${alerts.length} alerts`
    : `Resolved: ${resolved.length === 1 ? resolved[0]!.title : `${resolved.length} alerts`}`;
  return {
    text: lines.join("\n"),
    title,
    kind: "alert",
    items: [
      ...alerts.map((a) => ({ ...itemPayload(a, base), state: "open" })),
      ...resolved.map((r) => ({ id: r.key, title: r.title, state: "resolved" })),
    ],
  };
}

export async function runNotify(deps: NotifyDeps = defaultNotifyDeps()): Promise<NotifyResult> {
  if (!deps.switchOn()) return NOT_RUN("notify switch is off");
  const env = deps.env();
  if (!env.webhookUrl) {
    return NOT_RUN("NOTIFY_WEBHOOK_URL is not set; the feed at /feed.xml still works");
  }
  const now = deps.now();
  const input = await deps.readInput(now);
  const standing = notableAlerts(input);
  const sent = await deps.readSent();
  const unread = unreadSources(input);
  const plan = planNotifications(standing, sent, now, unread);
  const result: NotifyResult = {
    ran: true,
    reason: "",
    alertsSent: 0,
    resolvedSent: 0,
    digestSent: false,
    failed: [],
  };
  const post = (p: WebhookPayload): Promise<WebhookResult> =>
    postWebhook(env.webhookUrl!, p, deps.fetchImpl);

  if (plan.alerts.length || plan.resolved.length) {
    const r = await post(alertPayload(plan.alerts, plan.resolved, env.publicBaseUrl));
    if (r.ok) {
      for (const a of plan.alerts) {
        await deps.recordSent(
          { key: a.key, kind: "alert", at: now.toISOString(), title: a.title },
          a.summary,
        );
      }
      for (const s of plan.resolved) {
        await deps.recordSent(
          { key: s.key, kind: "resolved", at: now.toISOString(), title: s.title },
          `Cleared: ${s.title}`,
        );
      }
      result.alertsSent = plan.alerts.length;
      result.resolvedSent = plan.resolved.length;
    } else result.failed.push(`alerts: ${r.error}`);
  }

  if (plan.digest) {
    const since = new Date(now.getTime() - 24 * 3_600_000);
    const decisions = await deps.readDecisions(since);
    const records = notableRecords(input.events, WITHDRAWAL_TABLE);
    const digest = buildDigest(
      decisions,
      records,
      standing,
      now,
      (k) => k.replace(/_/g, " "),
      new Set(Object.keys(WITHDRAWAL_TABLE)),
      unread,
    );
    const r = await post({
      text: digest.text,
      title: `Daily digest ${now.toISOString().slice(0, 10)}`,
      kind: "digest",
      items: [
        { counts: digest.counts },
        ...digest.withdrawals.map((w) => itemPayload(w, env.publicBaseUrl)),
        ...standing.map((a) => ({ ...itemPayload(a, env.publicBaseUrl), state: "open" })),
      ],
    });
    if (r.ok) {
      const kind: SentKind = "digest";
      await deps.recordSent(
        { key: digestKey(now), kind, at: now.toISOString(), title: "Daily digest" },
        digest.text.split("\n").slice(0, 2).join(" "),
      );
      result.digestSent = true;
    } else result.failed.push(`digest: ${r.error}`);
  }

  const parts = [
    `${result.alertsSent} alert(s) sent`,
    `${result.resolvedSent} resolved`,
    result.digestSent ? "digest sent" : plan.digest ? "digest not sent" : "no digest due",
    `${standing.length} standing`,
  ];
  if (unread.length) parts.push(`could not read ${unread.map((u) => u.what).join(", ")}`);
  if (result.failed.length) parts.push(`failed, will retry: ${result.failed.join("; ")}`);
  result.reason = parts.join(", ");
  return result;
}

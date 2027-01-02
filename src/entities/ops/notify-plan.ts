/**
 * What the notifier owes a person at this moment, from what it has already sent. Pure: the sends
 * are read back from the ledger (`notification_sent` events), so a restart forgets nothing.
 */
import type { NotableEvent, NotableItem, UnreadSource } from "./notable";

export type SentKind = "alert" | "resolved" | "digest";

/** One recorded send: the alert key (or `digest:<day>`), what kind it was, when, and its title. */
export interface SentRecord {
  key: string;
  kind: SentKind;
  at: string;
  title?: string;
}

export const REPEAT_AFTER_MS = 24 * 3_600_000;
export const DIGEST_HOUR_UTC = 6;
export const DIGEST_WINDOW_MS = 24 * 3_600_000;

export const digestKey = (now: Date) => `digest:${now.toISOString().slice(0, 10)}`;

export interface NotifyPlan {
  /** Alerts to send: new ones, and ones that still stand and were last sent over a day ago. */
  alerts: NotableItem[];
  /**
   * Alerts that were sent and have cleared since: title and key kept from the send. One whose source
   * could not be read is left out: it stays sent, and is told about when the source reads again.
   */
  resolved: { key: string; title: string }[];
  /** Whether the daily digest is due. */
  digest: boolean;
}

export function planNotifications(
  standing: readonly NotableItem[],
  sent: readonly SentRecord[],
  now: Date,
  unread: readonly UnreadSource[] = [],
): NotifyPlan {
  // The newest of alert/resolved per key says whether it is open from the reader's side.
  const latest = new Map<string, SentRecord>();
  for (const s of sent) {
    if (s.kind === "digest") continue;
    const seen = latest.get(s.key);
    const later = seen && Date.parse(s.at) - Date.parse(seen.at);
    // On a tie "resolved" wins: it is what follows an alert.
    if (!seen || later! > 0 || (later === 0 && s.kind === "resolved")) latest.set(s.key, s);
  }
  const stands = new Set(standing.map((a) => a.key));
  const alerts = standing.filter((a) => {
    const last = latest.get(a.key);
    if (!last || last.kind === "resolved") return true;
    return now.getTime() - Date.parse(last.at) >= REPEAT_AFTER_MS;
  });
  const unknown = (key: string) => unread.some((u) => u.alerts.some((a) => key.startsWith(a)));
  const resolved = [...latest.values()]
    .filter((s) => s.kind === "alert" && !stands.has(s.key) && !unknown(s.key))
    .map((s) => ({ key: s.key, title: s.title ?? s.key }));
  const key = digestKey(now);
  const digest =
    now.getUTCHours() >= DIGEST_HOUR_UTC && !sent.some((s) => s.kind === "digest" && s.key === key);
  return { alerts, resolved, digest };
}

export interface Digest {
  text: string;
  /** Counts per ledger kind over the window, decisions only. */
  counts: Record<string, number>;
  withdrawals: NotableItem[];
}

/**
 * The last 24 hours in plain text: how many decisions of each kind, every withdrawal listed, and
 * the alerts that stand, and what could not be read. `label` names a kind; `withdrawalKinds` says
 * which are withdrawals.
 */
export function buildDigest(
  events: readonly NotableEvent[],
  records: readonly NotableItem[],
  standing: readonly NotableItem[],
  now: Date,
  label: (kind: string) => string,
  withdrawalKinds: ReadonlySet<string>,
  unread: readonly UnreadSource[] = [],
): Digest {
  const since = now.getTime() - DIGEST_WINDOW_MS;
  const counts: Record<string, number> = {};
  for (const e of events) {
    if (Date.parse(e.at) < since) continue;
    counts[e.action] = (counts[e.action] ?? 0) + 1;
  }
  const withdrawals = records.filter(
    (r) => r.action && withdrawalKinds.has(r.action) && Date.parse(r.at) >= since,
  );
  const lines = [`Daily digest, ${now.toISOString().slice(0, 10)}`];
  const kinds = Object.keys(counts).sort();
  lines.push(
    kinds.length
      ? "Decided in the last 24 hours: " + kinds.map((k) => `${counts[k]} ${label(k)}`).join("; ")
      : "Nothing was decided in the last 24 hours.",
  );
  if (withdrawals.length) {
    lines.push("Withdrawn:");
    for (const w of withdrawals.slice(0, 20)) lines.push(`- ${w.title}: ${w.summary}`);
    if (withdrawals.length > 20) lines.push(`- and ${withdrawals.length - 20} more`);
  }
  lines.push(
    standing.length
      ? "Alerts standing: " + standing.map((a) => a.title).join("; ")
      : unread.some((u) => u.alerts.length)
        ? "No alert stands among what could be read."
        : "No alerts standing.",
  );
  if (unread.length) {
    lines.push(
      `Could not be read: ${unread.map((u) => u.what).join(", ")}. What they would show is missing here.`,
    );
  }
  return { text: lines.join("\n"), counts, withdrawals };
}

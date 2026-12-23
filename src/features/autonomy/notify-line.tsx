import { useNotifyStatus } from "./use-operations-status";

/**
 * One line: where the feed is, and whether a webhook is set. The webhook address is never shown
 * (it may carry a secret); the server says only whether it is set.
 */
export function NotifyLine() {
  const { data: status, error } = useNotifyStatus();
  return (
    <p className="text-xs text-muted-foreground">
      Alerts and decisions: Atom feed at <a href="/feed.xml">/feed.xml</a>.{" "}
      {status === null
        ? error
          ? "Whether a webhook is set could not be read."
          : "Checking the webhook."
        : status.webhookConfigured
          ? "A webhook is configured: alerts and a daily digest are sent to it."
          : "No webhook is configured (NOTIFY_WEBHOOK_URL), so nothing is sent; the feed still works."}
    </p>
  );
}

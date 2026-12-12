import { useEffect, useState } from "react";
import { fetchNotifyStatus, type NotifyStatus } from "@/shared/infra/notify/feed.functions";

/**
 * One line: where the feed is, and whether a webhook is set. The webhook address is never shown
 * (it may carry a secret); the server says only whether it is set.
 */
export function NotifyLine() {
  const [status, setStatus] = useState<NotifyStatus | null>(null);
  useEffect(() => {
    let live = true;
    fetchNotifyStatus()
      .then((s) => live && setStatus(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return (
    <p className="text-xs text-muted-foreground">
      Alerts and decisions: Atom feed at <a href="/feed.xml">/feed.xml</a>.{" "}
      {status === null
        ? "Checking the webhook."
        : status.webhookConfigured
          ? "A webhook is configured: alerts and a daily digest are sent to it."
          : "No webhook is configured (NOTIFY_WEBHOOK_URL), so nothing is sent; the feed still works."}
    </p>
  );
}

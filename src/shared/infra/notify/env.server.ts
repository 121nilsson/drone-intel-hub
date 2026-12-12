/**
 * The two operator settings of the notifier. Neither address is ever shown by the app: a webhook
 * address often carries a secret, so only whether it is set is reported.
 */
export interface NotifyEnv {
  webhookUrl: string | undefined;
  publicBaseUrl: string | undefined;
}

/** An http(s) origin, without a path or trailing slash; anything else is no setting. */
export function parseBaseUrl(raw: string | undefined): string | undefined {
  const text = raw?.trim();
  if (!text) return undefined;
  try {
    const u = new URL(text);
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    return `${u.protocol}//${u.host}`;
  } catch {
    return undefined;
  }
}

export function notifyEnv(): NotifyEnv {
  return {
    webhookUrl: process.env["NOTIFY_WEBHOOK_URL"]?.trim() || undefined,
    publicBaseUrl: parseBaseUrl(process.env["PUBLIC_BASE_URL"]),
  };
}

/** The address links in the feed are built on: the operator's setting, else the request's own origin. */
export function feedBase(request: Request, env: NotifyEnv = notifyEnv()): string {
  return env.publicBaseUrl ?? new URL(request.url).origin;
}

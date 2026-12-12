import { createServerFn } from "@tanstack/react-start";

/** The thin entry the /feed.xml route calls; the work is in feed.server.ts. */
export async function feedResponse(request: Request): Promise<Response> {
  const { serveFeed } = await import("./feed.server");
  return await serveFeed(request);
}

/** The Operations page's line about the feed and the webhook: whether it is set, never its address. */
export interface NotifyStatus {
  webhookConfigured: boolean;
  publicBaseUrlConfigured: boolean;
}

export const fetchNotifyStatus = createServerFn({ method: "GET" }).handler(
  async (): Promise<NotifyStatus> => {
    const { notifyEnv } = await import("./env.server");
    const env = notifyEnv();
    return { webhookConfigured: !!env.webhookUrl, publicBaseUrlConfigured: !!env.publicBaseUrl };
  },
);

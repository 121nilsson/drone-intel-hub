import { createServerFn } from "@tanstack/react-start";
import { fetchOne } from "./fetch-posts";
import type { MonitoredSource } from "@/entities/source/types";
import type { SourceFetchHealth } from "@/shared/contracts/autonomy-insights";

export type { FetchedPost } from "./fetch-posts";

interface Input {
  platform: "X" | "Telegram" | "RSS" | "Web" | "Bluesky";
  handle: string;
  /** The followed source, so that an index page is read from the links it has not given yet. */
  sourceId?: string | undefined;
}

/**
 * Fetches recent public posts for a monitored source. X requires a paid API unless an RSS bridge
 * is configured, so it is unsupported by default.
 *
 * The article extractor is imported lazily and injected: `fetch-posts.ts` is on the browser's
 * import path, so a static import of jsdom would pull a DOM parser into the client bundle.
 */
export const fetchSourcePosts = createServerFn({ method: "POST" })
  .validator((d: Input) => {
    if (!d || typeof d.handle !== "string" || d.handle.length > 300)
      throw new Error("Invalid source");
    if (d.sourceId !== undefined && (typeof d.sourceId !== "string" || d.sourceId.length > 300))
      throw new Error("Invalid source id");
    return d;
  })
  .handler(async ({ data }) => {
    const { extractArticle } = await import("../article.server");
    const { serverBuildIdentity } = await import("../build-identity.server");
    const { fetchThirdParty } = await import("./safe-fetch.server");
    const { storedIdsOf } = await import("./stored-ids.server");
    const { serverServices } = await import("../server-services.server");
    const { backend } = serverServices();
    const sourceId = data.sourceId;
    const source: MonitoredSource = {
      id: `fetch-${data.handle}`,
      name: data.handle,
      platform: data.platform,
      handle: data.handle,
      domain: "Multi",
      notes: "Ad-hoc manual fetch",
    };
    return fetchOne(source, {
      timeoutMs: Number(process.env["FETCH_TIMEOUT_MS"] ?? 15_000),
      ...(process.env["X_BRIDGE_BASE"] ? { xBridgeBase: process.env["X_BRIDGE_BASE"] } : {}),
      ...(process.env["X_JINA_READER"] === "1" ? { xJinaReader: true } : {}),
      article: extractArticle,
      ...(sourceId && backend.capabilities.sql
        ? {
            storedIds: storedIdsOf(sourceId, async (ids) => {
              const store = await backend.documents();
              const found = await store.loadByIds("dispatches", ids);
              return found.map((entry) => entry.doc.id);
            }),
          }
        : {}),
      // The handle comes from the browser here, so it is held to the same rule as a followed link.
      fetchLink: fetchThirdParty,
      fetchHandle: fetchThirdParty,
      execution: { environment: "server", build: serverBuildIdentity() },
    });
  });

/**
 * Per-source fetch health for the Autonomy page. The window is clamped to the log's retention, so
 * a page cannot ask for history the log no longer keeps.
 */
export const fetchSourceFetchHealth = createServerFn({ method: "GET" })
  .validator((d: { days?: number } | undefined) => ({
    days:
      typeof d?.days === "number" && Number.isFinite(d.days)
        ? Math.min(Math.max(Math.floor(d.days), 1), 90)
        : 30,
  }))
  .handler(async ({ data }): Promise<SourceFetchHealth[]> => {
    const { listSourceFetchHealth } = await import("./fetch-log.server");
    return await listSourceFetchHealth(data.days);
  });

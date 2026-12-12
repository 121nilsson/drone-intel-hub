import { atomFeed } from "@/entities/ops/atom";
import { feedBase } from "./env.server";
import { readNotable } from "./notable.server";

export const FEED_LIMIT = 100;

/** The Atom feed: the newest 100 alerts and decisions. A read that fails is a 503, not an empty feed. */
export async function serveFeed(request: Request, now = new Date()): Promise<Response> {
  try {
    const items = await readNotable(now, FEED_LIMIT);
    return new Response(atomFeed(items, feedBase(request), now), {
      headers: {
        "Content-Type": "application/atom+xml; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    console.error("[feed] could not build the feed", e);
    return new Response("The feed could not be built.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

import { createFileRoute } from "@tanstack/react-router";
import { feedResponse } from "@/shared/infra/notify/feed.functions";

/** An Atom feed of alerts and decisions, for any feed reader. Public like the rest of the app. */
export const Route = createFileRoute("/feed.xml")({
  server: {
    handlers: {
      GET: ({ request }) => feedResponse(request),
    },
  },
});

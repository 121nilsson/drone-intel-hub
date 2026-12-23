import { createFileRoute } from "@tanstack/react-router";
import { EnginePage } from "@/features/autonomy/engine-page";

const title = "Engine health — DRONE//INT";
const description =
  "The engine in four questions: is it right, does it run, is it improving and what does it cost.";

export const Route = createFileRoute("/engine")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => <EnginePage />,
});

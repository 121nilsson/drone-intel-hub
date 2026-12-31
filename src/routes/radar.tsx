import { createFileRoute } from "@tanstack/react-router";
import { RadarPage } from "@/features/radar/radar-page";

const title = "Radar — DRONE//INT";
const description =
  "What stood out in the week's reporting on drone systems, and what else could explain it.";

export const Route = createFileRoute("/radar")({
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
  component: () => <RadarPage />,
});

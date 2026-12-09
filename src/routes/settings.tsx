import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage } from "@/features/settings/settings-page";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings — DRONE//INT" },
      {
        name: "description",
        content:
          "Adjust display preferences and inspect inference providers and extraction thresholds.",
      },
      { property: "og:title", content: "Settings — DRONE//INT" },
      {
        property: "og:description",
        content:
          "Adjust display preferences and inspect inference providers and extraction thresholds.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

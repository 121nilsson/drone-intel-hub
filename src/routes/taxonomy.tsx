import { createFileRoute } from "@tanstack/react-router";
import { TaxonomyPage } from "@/features/taxonomy/taxonomy-page";

export const Route = createFileRoute("/taxonomy")({
  head: () => ({
    meta: [
      { title: "Taxonomy — DRONE//INT" },
      {
        name: "description",
        content:
          "The propulsion, installation and protocol terms, how many systems each covers, and the strings no term covers yet.",
      },
      { property: "og:title", content: "Taxonomy — DRONE//INT" },
      {
        property: "og:description",
        content:
          "The propulsion, installation and protocol terms, how many systems each covers, and the strings no term covers yet.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => <TaxonomyPage />,
});

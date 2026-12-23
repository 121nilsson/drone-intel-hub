import { createFileRoute } from "@tanstack/react-router";
import { FamiliesPage } from "@/features/families/families-page";

const desc =
  "Drone families and their variants, each variant with its leading figure, and variants the names suggest.";

export const Route = createFileRoute("/families")({
  head: () => ({
    meta: [
      { title: "Families — DRONE//INT" },
      { name: "description", content: desc },
      { property: "og:title", content: "Families — DRONE//INT" },
      { property: "og:description", content: desc },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => <FamiliesPage />,
});

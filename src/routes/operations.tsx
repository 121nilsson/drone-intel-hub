import { createFileRoute } from "@tanstack/react-router";
import { OperationsPage } from "@/features/autonomy/operations-page";
import { CatalogUpkeep } from "@/features/catalog/catalog-upkeep";

const desc =
  "Whether the engine is running: which loops are switched on, when each job last ran, what the AI work costs, which sources fail to fetch and whether the backups restore.";

export const Route = createFileRoute("/operations")({
  head: () => ({
    meta: [
      { title: "Operations — DRONE//INT" },
      { name: "description", content: desc },
      { property: "og:title", content: "Operations — DRONE//INT" },
      { property: "og:description", content: desc },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div className="space-y-6">
      <OperationsPage />
      <CatalogUpkeep />
    </div>
  ),
});

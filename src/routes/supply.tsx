import { createFileRoute } from "@tanstack/react-router";
import { SupplyChainPage } from "@/features/supply-chain/supply-chain-page";
import { parseSupplySearch } from "@/features/supply-chain/supply-state";

const title = "Supply chain — DRONE//INT";
const description =
  "Which organisations, makers and named components stand behind which systems, from which countries, and which are shared across the sides of the war.";

export const Route = createFileRoute("/supply")({
  // The tab, query and selected row are URL state so a pivot can be linked.
  validateSearch: (s: Record<string, unknown>) => parseSupplySearch(s),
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
  component: SupplyRoute,
});

function SupplyRoute() {
  const url = Route.useSearch();
  const navigate = Route.useNavigate();
  return <SupplyChainPage url={url} setUrl={(next) => navigate({ search: next, replace: true })} />;
}

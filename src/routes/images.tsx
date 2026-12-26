import { createFileRoute } from "@tanstack/react-router";
import { ImagesPage } from "@/features/images/images-page";
import { parseImagesSearch } from "@/features/images/search";

const title = "Images — DRONE//INT";
const description =
  "Every stored picture: sort it, link it to the system it shows or delete it, and see how the people filter does.";

export const Route = createFileRoute("/images")({
  // The chosen pictures and the page are shareable state.
  validateSearch: parseImagesSearch,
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
  component: ImagesRoute,
});

function ImagesRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ImagesPage
      search={search}
      onSearch={(next) => navigate({ search: next, resetScroll: next.from !== search.from })}
    />
  );
}

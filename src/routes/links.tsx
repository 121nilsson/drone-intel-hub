import { createFileRoute } from "@tanstack/react-router";
import { LinksPage } from "@/features/links/links-page";
import { parseLinksSearch } from "@/features/links/links-state";

const title = "Links — DRONE//INT";
const description =
  "What connects systems, parts, organisations and deals in the catalogue, and what each link rests on.";

export const Route = createFileRoute("/links")({
  // What is looked at and how is URL state, so a view can be linked.
  validateSearch: (s: Record<string, unknown>) => parseLinksSearch(s),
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
  component: LinksRoute,
});

function LinksRoute() {
  const url = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <LinksPage
      url={url}
      // Back goes to the object looked at before, not to the filter before.
      setUrl={(next, { push = false } = {}) =>
        void navigate({ search: next, replace: !push, resetScroll: false })
      }
    />
  );
}

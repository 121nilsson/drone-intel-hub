import { createFileRoute } from "@tanstack/react-router";
import { IntakePage } from "@/features/intake/intake-page";
import { intakePageParams, parseIntakePage, withIntakePage } from "@/features/intake/intake-search";

export const Route = createFileRoute("/intake")({
  validateSearch: (
    s: Record<string, unknown>,
  ): {
    draft?: string;
    source?: string;
    page?: string;
    standing?: string;
    paste?: string;
  } => ({
    ...(typeof s["draft"] === "string" ? { draft: s["draft"] } : {}),
    ...(typeof s["source"] === "string" ? { source: s["source"] } : {}),
    ...(typeof s["standing"] === "string" ? { standing: s["standing"] } : {}),
    ...(s["paste"] === "1" || s["paste"] === 1 ? { paste: "1" } : {}),
    ...intakePageParams(s["page"]),
  }),
  head: () => ({
    meta: [
      { title: "Queue — DRONE//INT" },
      {
        name: "description",
        content: "What the rules could not settle at once, what settles it, and what became of it.",
      },
      { property: "og:title", content: "Queue — DRONE//INT" },
      {
        property: "og:description",
        content: "What the rules could not settle at once, what settles it, and what became of it.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: IntakeRoute,
});

function IntakeRoute() {
  const { draft, source, page, standing, paste } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <IntakePage
      initialStanding={standing}
      draft={draft}
      draftSource={source}
      pasting={paste === "1"}
      onPasteClosed={() => navigate({ search: ({ paste: _done, ...rest }) => rest, replace: true })}
      page={parseIntakePage(page)}
      onPageChange={(next) =>
        navigate({ search: (prev) => withIntakePage(prev, next), replace: true })
      }
    />
  );
}

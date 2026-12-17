import { createFileRoute } from "@tanstack/react-router";
import { AnalyticsPage } from "@/features/analytics/analytics-page";
export const Route = createFileRoute("/analytics")({
  validateSearch: (s: Record<string, unknown>) => ({
    section:
      Number.isInteger(Number(s["section"])) &&
      Number(s["section"]) >= 0 &&
      Number(s["section"]) <= 11
        ? Number(s["section"])
        : 0,
  }),
  head: () => ({ meta: [{ title: "Analytics — DRONE//INT" }] }),
  component: function AnalyticsRoute() {
    return <AnalyticsPage initial={Route.useSearch().section} />;
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { EventsPage } from "@/features/incidents/events-page";
import { parseEventsSearch } from "@/features/incidents/search";

const title = "Events — DRONE//INT";
const description =
  "Strikes, shootdowns, sightings and captures our sources report, as a list and on a map.";

export const Route = createFileRoute("/events")({
  // The filters, the chosen place and the opened event are shareable state.
  validateSearch: parseEventsSearch,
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
  component: EventsRoute,
});

function EventsRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <EventsPage
      search={search}
      onSearch={(next) => navigate({ search: next, replace: true, resetScroll: false })}
    />
  );
}

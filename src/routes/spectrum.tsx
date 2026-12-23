import { createFileRoute } from "@tanstack/react-router";
import { SpectrumPage } from "@/features/spectrum/spectrum-page";

const title = "Spectrum Cat & Mouse — DRONE//INT";
const description =
  "Drone links vs jammer blankets and C-UAS radar bands: links no recorded jammer reaches, fiber bypasses and detection coverage.";

export const Route = createFileRoute("/spectrum")({
  validateSearch: (s: Record<string, unknown>): { focus?: string } => ({
    ...(typeof s["focus"] === "string" && s["focus"] ? { focus: s["focus"] } : {}),
  }),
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
  component: SpectrumRoute,
});

// Named (uppercase) so eslint's react-hooks rule recognizes it as a component:
// Route.useSearch() may only be called from a component or a hook.
function SpectrumRoute() {
  const { focus } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SpectrumPage
      focus={focus}
      onFocusChange={(id) =>
        navigate({ to: "/spectrum", search: id ? { focus: id } : {}, replace: true })
      }
    />
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { LedgerPage } from "@/features/autonomy/ledger-page";

const title = "Ledger — DRONE//INT";
const description =
  "Every decision the system made on its own, kept for good: filter by kind or by the system it concerns.";

const text = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined;

export const Route = createFileRoute("/ledger")({
  // The kind and the target are URL state so a dossier can link to its own history.
  validateSearch: (s: Record<string, unknown>): { kind?: string; target?: string } => {
    const kind = text(s["kind"]);
    const target = text(s["target"]);
    return { ...(kind ? { kind } : {}), ...(target ? { target } : {}) };
  },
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
  component: LedgerRoute,
});

function LedgerRoute() {
  const { kind, target } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <LedgerPage
      kind={kind}
      target={target}
      onChange={(next) =>
        navigate({
          search: {
            ...(next.kind ? { kind: next.kind } : {}),
            ...(next.target ? { target: next.target } : {}),
          },
          replace: true,
        })
      }
    />
  );
}

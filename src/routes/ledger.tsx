import { createFileRoute } from "@tanstack/react-router";
import { LedgerPage, type LedgerFilter } from "@/features/autonomy/ledger-page";
import { MisfiledNames } from "@/features/families/misfiled-names";
import { LEDGER_STATES } from "@/shared/contracts/ledger-repo";

const title = "Ledger — DRONE//INT";
const description =
  "Every decision the system made on its own, kept for good: filter by kind, by loop, by the system it concerns or by what was taken back.";

const text = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined;

export const Route = createFileRoute("/ledger")({
  // The filters are URL state so a dossier can link to its own history.
  validateSearch: (s: Record<string, unknown>): LedgerFilter => {
    const kind = text(s["kind"]);
    const target = text(s["target"]);
    const loop = text(s["loop"]);
    const state = LEDGER_STATES.find((x) => x === s["state"]);
    return {
      ...(kind ? { kind } : {}),
      ...(target ? { target } : {}),
      ...(loop ? { loop } : {}),
      ...(state ? { state } : {}),
      ...(s["runs"] === true ? { runs: true } : {}),
    };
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
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <LedgerPage
      {...search}
      extra={<MisfiledNames />}
      onChange={(next) =>
        navigate({
          search: {
            ...(next.kind ? { kind: next.kind } : {}),
            ...(next.target ? { target: next.target } : {}),
            ...(next.loop ? { loop: next.loop } : {}),
            ...(next.state ? { state: next.state } : {}),
            ...(next.runs ? { runs: true } : {}),
          },
          replace: true,
        })
      }
    />
  );
}

import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { passPathLabel } from "@/entities/drone/verifier-paths";
import type { VerifierPathRow, VerifierPathsStatus } from "@/shared/contracts/verifier-paths";
import { fetchVerifierPaths } from "@/shared/infra/verification/verifier-paths.functions";

/**
 * What `fetchVerifierPaths` answers when there is no database: no ledger, so nothing can be held
 * and the line says nothing (the briefing's autonomy panel is left out in the same case).
 */
const NO_DATABASE = "no database configured";

type Read =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ok"; value: VerifierPathsStatus };

const day = (iso: string | undefined) => (iso ? iso.slice(0, 10) : "an unrecorded day");

/**
 * Claims a hold has turned uncertain: the markers standing, or the count at the hold before the
 * hourly run has put them on.
 */
const claimsHeld = (r: VerifierPathRow) =>
  r.claims.held > 0 ? r.claims.held : (r.standing.claimsAtHold ?? 0);

/**
 * One line when a verifier pass path is held: which, since when and how many claims it holds
 * unconfirmed. Silent when nothing is held, like the known-answers line beside it, and also while
 * the switch is off, because no marker stands then. A failed read is said, not left as silence: a
 * missing line would read as "nothing held".
 */
export function VerifierPathsLine() {
  const [read, setRead] = useState<Read>({ status: "loading" });
  useEffect(() => {
    let live = true;
    fetchVerifierPaths().then(
      (value) => {
        if (live) setRead({ status: "ok", value });
      },
      (e: unknown) => {
        if (live) setRead({ status: "error", message: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, []);

  if (read.status === "loading") return null;
  if (read.status === "error")
    return (
      <p className="font-mono text-xs text-muted-foreground" role="status">
        The verifier&apos;s held paths could not be read: {read.message}
      </p>
    );
  const s = read.value;
  if (!s.available)
    return s.reason && s.reason !== NO_DATABASE ? (
      <p className="font-mono text-xs text-muted-foreground" role="status">
        The verifier&apos;s held paths could not be read: {s.reason}
      </p>
    ) : null;
  const held = s.switchOn ? s.paths.filter((p) => p.standing.kind === "held") : [];
  if (!held.length) return null;
  return (
    <p className="font-mono text-xs text-muted-foreground" role="status">
      <span className="text-destructive">
        Verifier path held:{" "}
        {held
          .map((p) => {
            const n = claimsHeld(p);
            return `${passPathLabel(p.rule)} since ${day(p.standing.since)}, ${n} claim${n === 1 ? "" : "s"} unconfirmed`;
          })
          .join("; ")}
        .
      </span>{" "}
      <Link to="/autonomy" hash="verifier-paths" className="text-primary hover:underline">
        Details →
      </Link>
    </p>
  );
}

import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { passPathLabel } from "@/entities/drone/verifier-paths";
import type { HeldVerifierPaths } from "@/shared/contracts/verifier-paths";
import { fetchHeldVerifierPaths } from "@/shared/infra/verification/verifier-paths.functions";

type Read =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ok"; value: HeldVerifierPaths };

const day = (iso: string) => iso.slice(0, 10);

/**
 * One line when a verifier pass path is held: which, since when and how many claims the hold
 * turned unconfirmed (the count recorded when it was held). Silent when nothing is held, like the
 * known-answers line beside it, and also while the switch is off, because no marker stands then.
 * A failed read is said, not left as silence: a missing line would read as "nothing held". It
 * reads the ledger alone (`fetchHeldVerifierPaths`), not the whole panel's status.
 */
export function VerifierPathsLine() {
  const [read, setRead] = useState<Read>({ status: "loading" });
  useEffect(() => {
    let live = true;
    fetchHeldVerifierPaths().then(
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

  const failure = (message: string) => (
    <p className="font-mono text-xs text-muted-foreground" role="status">
      The verifier&apos;s held paths could not be read: {message}
    </p>
  );
  if (read.status === "loading") return null;
  if (read.status === "error") return failure(read.message);
  const s = read.value;
  if (!s.available) return s.cause === "failed" ? failure(s.reason) : null;
  if (!s.switchOn || !s.held.length) return null;
  return (
    <p className="font-mono text-xs text-muted-foreground" role="status">
      <span className="text-destructive">
        Verifier path held:{" "}
        {s.held
          .map(
            (p) =>
              `\u201c${passPathLabel(p.rule)}\u201d since ${day(p.since)}, ${p.claims} claim${p.claims === 1 ? "" : "s"} unconfirmed`,
          )
          .join("; ")}
        .
      </span>{" "}
      <Link to="/autonomy" hash="verifier-paths" className="text-primary hover:underline">
        Details →
      </Link>
    </p>
  );
}

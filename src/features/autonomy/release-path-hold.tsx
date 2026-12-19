import { useState } from "react";
import { VERIFIER_VERSION } from "@/entities/drone/verification";
import { passPathLabel } from "@/entities/drone/verifier-paths";
import { undoVerifierPathHold } from "@/shared/infra/verification/verifier-paths.functions";
import { Btn } from "@/shared/ui/primitives";

/**
 * The owner's way back from a held verifier path, on the Autonomy panel and on the Ledger row of
 * the hold. Two steps, like the other destructive-looking actions here: the first click says what
 * the release does, the second does it. The release is a ledger event of its own; the hourly
 * verification run takes the markers off, and the path is not held again under this verifier
 * version (a later version's measurement can hold it again).
 */
export function ReleasePathHold({
  rule,
  version = VERIFIER_VERSION,
  onDone,
}: {
  rule: string;
  /** The verifier version the release stands for; the code's own when the caller has none. */
  version?: string;
  /** Called after every attempt that reached the server, so the caller shows what is stored now. */
  onDone?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [released, setReleased] = useState(false);

  if (released)
    return (
      <span className="text-xs text-muted-foreground" role="status">
        Released. The hold comes off at the next hourly run, and each claim gets back the verdict
        its checks give.
      </span>
    );

  const release = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await undoVerifierPathHold({ data: { rule } });
      if (r.released) setReleased(true);
      else setError(`Not released: ${r.reason}.`);
      onDone?.();
    } catch (e) {
      setError(`Not released: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0 space-y-1">
      {confirming ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 border border-destructive/60 px-3 py-2 text-xs">
          <span className="min-w-0">
            Release this path (<strong>“{passPathLabel(rule)}”</strong>)? The hold comes off at the
            next hourly run and each claim gets back the verdict its checks give. The path is not
            held again under {version}.
          </span>
          <Btn size="sm" variant="danger" disabled={busy} onClick={release}>
            {busy ? "Releasing…" : "Confirm release"}
          </Btn>
          <Btn size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Btn>
        </div>
      ) : (
        <Btn size="sm" variant="ghost" onClick={() => setConfirming(true)}>
          Release
        </Btn>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

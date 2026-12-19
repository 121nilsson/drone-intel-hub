import { useState } from "react";
import { undoExternalAnswer } from "@/shared/infra/evaluation/external-answers.functions";
import { Btn } from "@/shared/ui/primitives";

/**
 * The owner's way back from a known answer the system took from Wikidata, on the Autonomy panel and
 * on the Ledger row that added it. Two steps: the first click says what taking it back does, the
 * second does it. The withdrawal is a ledger event of its own; the probes leave the answer out from
 * their next run, and the same Wikidata item and post are not paired again.
 */
export function TakeBackExternalAnswer({
  id,
  onDone,
}: {
  id: string;
  /** Called after every attempt that reached the server, so the caller shows what is stored now. */
  onDone?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done)
    return (
      <span className="text-xs text-muted-foreground" role="status">
        Taken back. The probes leave it out from their next run.
      </span>
    );

  const takeBack = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await undoExternalAnswer({ data: { id } });
      if (r.withdrawn) setDone(true);
      else setError(`Not taken back: ${r.reason}.`);
      onDone?.();
    } catch (e) {
      setError(`Not taken back: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0 space-y-1">
      {confirming ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 border border-destructive/60 px-3 py-2 text-xs">
          <span className="min-w-0">
            Take this known answer back? The probes stop grading the chain on it, and this Wikidata
            item and post are not paired again.
          </span>
          <Btn size="sm" variant="danger" disabled={busy} onClick={takeBack}>
            {busy ? "Taking back…" : "Confirm"}
          </Btn>
          <Btn size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Btn>
        </div>
      ) : (
        <Btn size="sm" variant="ghost" onClick={() => setConfirming(true)}>
          Take back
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

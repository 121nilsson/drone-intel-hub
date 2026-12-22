import { useState } from "react";
import { Btn } from "@/shared/ui/primitives";

/**
 * The owner's way back from one decision. Two steps: the first click says what taking it back does,
 * the second does it. The withdrawal is a ledger event of its own.
 */
export function TakeBack({
  label = "Take back",
  failed = "Not taken back",
  question,
  taken,
  run,
  onDone,
}: {
  /** What the button says. */
  label?: string;
  /** Said before the reason when it was not done. */
  failed?: string;
  /** What taking it back does, asked before it is done. */
  question: string;
  /** What is true once it is done. */
  taken: string;
  run: () => Promise<{ withdrawn: boolean; reason: string }>;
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
        {taken}
      </span>
    );

  const takeBack = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await run();
      if (r.withdrawn) setDone(true);
      else setError(`${failed}: ${r.reason}.`);
      onDone?.();
    } catch (e) {
      setError(`${failed}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0 space-y-1">
      {confirming ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 border border-destructive/60 px-3 py-2 text-xs">
          <span className="min-w-0">{question}</span>
          <Btn size="sm" variant="danger" disabled={busy} onClick={takeBack}>
            {busy ? "Working…" : "Confirm"}
          </Btn>
          <Btn size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Btn>
        </div>
      ) : (
        <Btn size="sm" variant="ghost" onClick={() => setConfirming(true)}>
          {label}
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

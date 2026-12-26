import { useState } from "react";
import { removeImage } from "@/shared/infra/media/media.functions";
import { Btn } from "../primitives";

/** Deletes a picture for good, in two steps: the first says what goes. */
export function RemoveImage({
  asset,
  onRemoved,
  onCancel,
}: {
  asset: string;
  /** Every asset that went: the picture's other stored sizes go with it. */
  onRemoved: (removed: readonly string[]) => void;
  /** The caller's own button was the first step: it starts at the question, and this closes it. */
  onCancel?: () => void;
}) {
  const [confirm, setConfirm] = useState(!!onCancel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await removeImage({ data: { id: asset } });
      if (res.ok) onRemoved(res.removed);
      else setError(res.reason);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!confirm)
    return (
      <Btn size="sm" variant="danger" onClick={() => setConfirm(true)}>
        Remove image
      </Btn>
    );
  return (
    <div className="space-y-2 border border-destructive/50 p-2 text-xs">
      <p>
        This picture is deleted, with every other size of it, taken off every post that carries it,
        and never stored again.
      </p>
      <div className="flex gap-2">
        <Btn size="sm" variant="danger" disabled={busy} onClick={go}>
          Delete for good
        </Btn>
        <Btn
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => (onCancel ? onCancel() : setConfirm(false))}
        >
          Cancel
        </Btn>
      </div>
      {error && <p className="text-destructive">Not removed: {error}</p>}
    </div>
  );
}

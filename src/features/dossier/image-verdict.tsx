import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useState } from "react";
import type { ImageVerdict, ImageVerdictValue } from "@/entities/media/types";
import { setImageVerdict } from "@/shared/infra/media/media.functions";
import { cn } from "@/lib/utils";
import { Btn } from "@/shared/ui/primitives";

/**
 * The optional thumb under a picture on a system's page: up "this is the system", down "not this
 * system". The reader has already placed the picture; a thumb only overrides that on this page,
 * and pressing the same thumb again takes it back. Nothing waits for one.
 */
export function ImageVerdictButtons({
  asset,
  copies = [],
  droneId,
  current,
  onChange,
}: {
  asset: string;
  /** Copies of the photo that hold a thumb too: taking it back clears those as well. */
  copies?: readonly string[];
  droneId: string;
  current: ImageVerdictValue | undefined;
  onChange: (asset: string, verdicts: Record<string, ImageVerdict>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const press = async (v: ImageVerdictValue) => {
    setBusy(true);
    setError(undefined);
    try {
      const verdict = current === v ? null : v;
      // An older thumb on another copy would otherwise come into force when this one goes.
      for (const id of verdict ? [asset] : new Set([...copies, asset])) {
        const res = await setImageVerdict({ data: { id, droneId, verdict } });
        if (!res.ok) {
          setError(res.reason);
          return;
        }
        onChange(id, res.verdicts);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "the thumb was not saved");
    } finally {
      setBusy(false);
    }
  };
  const button = (v: ImageVerdictValue, label: string, Icon: typeof ThumbsUp) => (
    <Btn
      variant="quiet"
      size="icon"
      disabled={busy}
      aria-pressed={current === v}
      aria-label={current === v ? `${label} (press again to take it back)` : label}
      title={current === v ? `${label} · press again to take it back` : label}
      onClick={() => void press(v)}
      className={cn("size-6", current === v && "text-primary")}
    >
      <Icon aria-hidden className="size-3.5" strokeWidth={current === v ? 2.25 : 1.5} />
    </Btn>
  );
  return (
    <span className="inline-flex items-center gap-0.5">
      {button("fits", "Shows this system", ThumbsUp)}
      {button("not_this", "Not this system", ThumbsDown)}
      {error && (
        <span role="alert" className="ml-1 text-2xs text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}

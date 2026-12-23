import { useState } from "react";
import { toast } from "sonner";

/**
 * Runs one catalogue operation at a time and says how it went. An operation returns a Promise: it is
 * awaited, so a refused or failed one shows its reason and never reads as done.
 */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const act = async (what: () => unknown, done: string) => {
    setBusy(true);
    try {
      const r = await what();
      if (r === undefined) toast.error("Nothing changed: the entry may have changed meanwhile.");
      else toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, act };
}

import { useCallback, useEffect, useState } from "react";

/**
 * Which folded sections of a long page are open, and ways to open one. The address opens its own,
 * so a link from another page lands on the content and not on a closed bar.
 */
export function useOpenSections(): {
  open: ReadonlySet<string>;
  show: (id: string) => void;
  toggle: (id: string) => void;
} {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const show = useCallback(
    (id: string) => setOpen((o) => (o.has(id) ? o : new Set(o).add(id))),
    [],
  );
  const toggle = useCallback(
    (id: string) =>
      setOpen((o) => {
        const next = new Set(o);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );
  useEffect(() => {
    const fromAddress = () => {
      const id = window.location.hash.slice(1);
      if (id) show(id);
    };
    fromAddress();
    window.addEventListener("hashchange", fromAddress);
    return () => window.removeEventListener("hashchange", fromAddress);
  }, [show]);
  return { open, show, toggle };
}

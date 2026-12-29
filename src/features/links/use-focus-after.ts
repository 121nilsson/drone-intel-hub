import { useEffect, useRef, type RefObject } from "react";

/**
 * Moves the keyboard's focus once `change` has happened, when what was pressed goes away with it:
 * the browser would send a keyboard user back to the top of the page.
 */
export function useFocusAfter<T extends HTMLElement>(
  change: unknown,
): { ref: RefObject<T | null>; ask: () => void } {
  const ref = useRef<T>(null);
  const asked = useRef(false);
  useEffect(() => {
    const el = asked.current ? ref.current : null;
    asked.current = false;
    if (!el) return;
    el.focus({ preventScroll: true });
    // Only where its beginning is out of sight, as in a long list on a phone.
    const { top } = el.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight * 0.8) el.scrollIntoView({ block: "start" });
  }, [change]);
  return {
    ref,
    ask: () => {
      asked.current = true;
    },
  };
}

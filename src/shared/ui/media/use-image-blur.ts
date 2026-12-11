import { useCallback, useSyncExternalStore } from "react";

const KEY = "drone-intel-hub:blur-images";
const listeners = new Set<() => void>();

const read = (): boolean => {
  try {
    return window.localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

function subscribe(f: () => void) {
  listeners.add(f);
  window.addEventListener("storage", f);
  return () => {
    listeners.delete(f);
    window.removeEventListener("storage", f);
  };
}

/**
 * Whether stored pictures start blurred. Default true: war photographs include bodies, and the
 * analyst turns it off once. The server snapshot is "blurred", so hydration matches the markup.
 */
export function useImageBlur(): [boolean, (next: boolean) => void] {
  const blur = useSyncExternalStore(subscribe, read, () => true);
  const set = useCallback((next: boolean) => {
    try {
      if (next) window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, "off");
    } catch {
      // Private mode: the choice lasts until the page is reloaded, nothing more to do.
    }
    for (const f of listeners) f();
  }, []);
  return [blur, set];
}

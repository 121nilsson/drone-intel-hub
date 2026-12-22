import { useCallback, useEffect, useState } from "react";
import { loadGeometry, type MapGeometry } from "./geometry";

/** The outlines, loaded when the first map mounts. */
export function useGeometry() {
  const [geometry, setGeometry] = useState<MapGeometry>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    loadGeometry()
      .then((g) => active && setGeometry(g))
      .catch((e: unknown) => {
        console.error("[map] outlines could not be loaded", e);
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { geometry, failed, retry };
}

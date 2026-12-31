import { useCallback, useEffect, useState } from "react";
import type { RadarAnswer } from "@/shared/contracts/radar";
import { fetchRadar } from "./radar.functions";

export type RadarState =
  | { status: "loading" }
  | { status: "ready"; answer: RadarAnswer }
  | { status: "failed"; error: string };

/** The stored night, asked for when the page opens. Loading on the server and while it hydrates. */
export function useRadar(): RadarState & { retry: () => void } {
  const [state, setState] = useState<RadarState>({ status: "loading" });
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    fetchRadar().then(
      (answer) => live && setState({ status: "ready", answer }),
      (e: unknown) => {
        console.error("[radar] the stored night could not be loaded", e);
        if (live) setState({ status: "failed", error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [asked]);
  const retry = useCallback(() => setAsked((n) => n + 1), []);
  return { ...state, retry };
}

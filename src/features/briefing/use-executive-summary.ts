import { useCallback, useEffect, useRef, useState } from "react";
import {
  readBriefingSummaryCache,
  writeBriefingSummaryCache,
} from "@/features/briefing/briefing-summary-cache";
import type {
  BriefingSummaryAnswer,
  BriefingSummaryStored,
} from "@/shared/contracts/briefing-summary";
import { fetchBriefingSummary, regenerateBriefingSummary } from "@/shared/infra/briefing.functions";
import { useServices } from "@/shared/infra/use-services";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface ExecutiveSummary {
  summary: BriefingSummaryStored | null;
  /** The stored one, the same for everyone; otherwise this browser wrote it. */
  shared: boolean;
  /** The server writes a new one each day. */
  daily: boolean;
  /** The server has none yet, and this page does not write one by itself. */
  missing: boolean;
  /** The server has not said yet what it has. */
  loading: boolean;
  generating: boolean;
  error: string | null;
  regenerate: () => void;
}

/**
 * The executive summary. The stored one is only read: a job writes it once a day, and the button
 * asks the server for a new one. Where the server cannot write one (no database, no AI provider, or
 * a reader who went on in browser storage), the browser writes its own from `context` once `ready`.
 */
export function useExecutiveSummary(context: string, ready: boolean): ExecutiveSummary {
  const { summarizer, verificationOnServer } = useServices();
  const [answer, setAnswer] = useState<BriefingSummaryAnswer | "loading" | "failed">("loading");
  const [summary, setSummary] = useState<BriefingSummaryStored | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Asked for at once: the stored text does not wait for the catalogue or the week's events.
  useEffect(() => {
    let live = true;
    fetchBriefingSummary()
      .then((a) => {
        if (!live) return;
        setAnswer(a);
        if (a.status === "server" && a.canWrite) setSummary(a.stored);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setAnswer("failed");
        setError(message(e));
      });
    return () => {
      live = false;
    };
  }, []);

  const server = typeof answer === "object" && answer.status === "server" && answer.canWrite;
  // A server that failed to answer is an error to show, unless the reader has left its catalogue.
  const own =
    answer === "failed" ? ready && !verificationOnServer : answer !== "loading" && !server;
  const [again, setAgain] = useState(0);
  /** The button was pressed and no new text has come yet, so the one at hand does not do. */
  const force = useRef(false);
  const summarizerRef = useRef(summarizer);
  summarizerRef.current = summarizer;
  useEffect(() => {
    if (!own || !ready) return;
    setError(null);
    const cached = force.current ? null : readBriefingSummaryCache();
    if (cached) {
      setSummary(cached);
      setGenerating(false);
      return;
    }
    // The context can change while one is written; only the newest request may answer.
    let live = true;
    setGenerating(true);
    summarizerRef.current
      .summarize(context)
      .then((text) => {
        if (!live) return;
        const entry = { summary: text, generatedAt: Date.now() };
        writeBriefingSummaryCache(entry);
        setSummary(entry);
      })
      .catch((e: unknown) => live && setError(message(e)))
      .finally(() => {
        if (!live) return;
        force.current = false;
        setGenerating(false);
      });
    return () => {
      live = false;
    };
  }, [own, ready, context, again]);

  // The text on screen stays until its replacement exists, also when that fails.
  const regenerate = useCallback(() => {
    if (own) {
      force.current = true;
      setAgain((n) => n + 1);
      return;
    }
    setError(null);
    setGenerating(true);
    regenerateBriefingSummary()
      .then(setSummary)
      .catch((e: unknown) => setError(message(e)))
      .finally(() => setGenerating(false));
  }, [own]);

  return {
    summary,
    shared: !own && summary !== null,
    daily: server && answer.daily,
    missing: server && !summary,
    loading: answer === "loading",
    generating,
    error,
    regenerate,
  };
}

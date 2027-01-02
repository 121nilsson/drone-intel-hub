import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { runTwoTier } from "@/shared/infra/ingest/pipeline";
import { fetchIntakeArticle, isBareUrl } from "@/shared/infra/sources/intake-fetch.functions";
import { useDispatches, useServices } from "@/shared/infra/use-services";
import { Input } from "@/shared/ui/fields";
import { FileDropZone } from "@/shared/ui/file-drop-zone";
import { Btn } from "@/shared/ui/primitives";

const SAMPLE = `Telegram dispatch: Russia launched Geran-5 jet drones, one intercepted by a STING S interceptor. 4 jammers onboard and new 1575 MHz CRPA. Cruise 600 km/h, range 1000 km, 90 kg warhead. Unit cost $15,000-$20,000.`;

/**
 * Reading a report by hand: a button that opens the form. A link that carries a draft opens it at
 * once. The form's state lives here and not in the sheet, so closing it while a report is being
 * read loses neither the text nor the answer.
 */
export function PasteDispatch({
  draft,
  draftSource,
  openNow,
  onClosed,
}: {
  draft?: string | undefined;
  draftSource?: string | undefined;
  /** Asked for by the address. `onClosed` takes it out again, so the next click opens it anew. */
  openNow?: boolean | undefined;
  onClosed?: (() => void) | undefined;
}) {
  const svc = useServices();
  const dispatches = useDispatches();
  const intakeFetch = useServerFn(fetchIntakeArticle);
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState("");
  const [source, setSource] = useState("Analyst paste");
  const [busy, setBusy] = useState(false);
  const [deep, setDeep] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => {
    if (!busy || !startedAt) return;
    const id = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(id);
  }, [busy, startedAt]);
  useEffect(() => {
    if (draft) {
      setRaw(draft);
      if (draftSource) setSource(draftSource);
      setOpen(true);
    }
  }, [draft, draftSource]);
  useEffect(() => {
    if (openNow) setOpen(true);
  }, [openNow]);
  const change = (next: boolean) => {
    setOpen(next);
    if (!next && openNow) onClosed?.();
  };

  const submit = async () => {
    if (!raw.trim()) return;
    setBusy(true);
    setStartedAt(Date.now());
    setMsg(null);
    setFailed(false);
    try {
      const {
        escalationThreshold,
        autoMergeThreshold,
        autoPromoteThreshold,
        autoDiscardThreshold,
        heuristicFirst,
      } = svc.settings;
      let text = raw;
      if (isBareUrl(raw)) {
        setMsg("Reading the linked article");
        const fetched = await intakeFetch({ data: { url: raw } });
        if (!fetched.ok) {
          setFailed(true);
          setMsg(
            `Could not read the link: ${fetched.error}. Paste the article text directly instead.`,
          );
          setBusy(false);
          setStartedAt(null);
          return;
        }
        // Keep the URL in the record for provenance; the extractor sees it plus the article body.
        text = `${raw.trim()}\n\n${fetched.text}`;
      }
      // The reading is checked against every name ever discarded, and the page holds only the queue.
      if (!svc.candidates.loaded) setMsg("Loading the stored readings");
      await svc.candidates.load();
      setMsg(null);
      const r = await runTwoTier(text, source, {
        ...svc,
        escalationThreshold,
        autoMergeThreshold,
        autoPromoteThreshold,
        autoDiscardThreshold,
        heuristicFirst,
        // Escalation is otherwise automatic: needsDeepAI only reaches tier 2 on low confidence,
        // unresolved multi-system attribution, or conflicting identity. An analyst pasting a
        // report by hand is the one case where the tier-2 budget is usually worth spending, so
        // this asks for it directly rather than leaving it to the gate. The tier-2 call runs
        // through the same provider chain as tier 1, so a busy provider falls back rather than
        // failing the paste.
        ...(deep ? { forceDeepAnalysis: true } : {}),
      });
      const conf = r.candidate.extraction.confidence;
      const by = `at ${Math.round(conf * 100)}% by Tier ${r.candidate.tier}`;
      setMsg(
        r.kind === "auto-merged"
          ? `Merged into ${r.droneId} ${by}`
          : r.kind === "auto-promoted"
            ? `Promoted as the new system ${r.droneId} ${by}`
            : r.kind === "auto-discarded"
              ? `Discarded as low confidence ${by}`
              : `Queued for triage ${by}`,
      );
      // Only what was read: the next report may have been pasted meanwhile.
      setRaw((now) => (now === raw ? "" : now));
    } catch (e) {
      setFailed(true);
      setMsg(`Extraction failed: ${(e as Error).message}`);
    }
    setBusy(false);
    setStartedAt(null);
  };

  const detectedLang = /[Ѐ-ӿ]/.test(raw)
    ? /[A-Za-z]/.test(raw)
      ? "Mixed script"
      : "Cyrillic"
    : raw.trim()
      ? "Latin"
      : null;
  const bareUrl = isBareUrl(raw);
  const possibleDuplicate = useMemo(() => {
    const m = raw.match(/https?:\/\/\S+/);
    if (!m) return false;
    const url = m[0];
    return dispatches.some((d) => d.url === url || d.text.includes(url));
  }, [raw, dispatches]);

  const status = [
    detectedLang &&
      `${detectedLang} script, ${raw.trim().length.toLocaleString("en-US")} characters`,
    bareUrl && "a link, read on the server when ingested",
    possibleDuplicate && "possibly ingested before",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <>
      <Btn onClick={() => setOpen(true)}>{busy ? "Reading…" : "Paste a dispatch"}</Btn>
      <Sheet open={open} onOpenChange={change}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Paste a dispatch</SheetTitle>
            <SheetDescription>
              The same rules decide it as any collected post. Their thresholds are in{" "}
              <Link to="/settings" hash="thresholds" className="text-primary underline">
                Settings
              </Link>
              .
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-4">
            <FileDropZone
              label="Dispatch text, a link or a dropped file"
              value={raw}
              onChange={setRaw}
              status={
                status && (
                  <span className={cn(possibleDuplicate && "text-warning")}>
                    {status[0]!.toUpperCase() + status.slice(1)}
                  </span>
                )
              }
            />
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="w-auto min-w-40 flex-1"
                placeholder="Source"
                aria-label="Source"
              />
              <Btn variant="ghost" onClick={() => setRaw(SAMPLE)}>
                Sample
              </Btn>
              <Btn onClick={submit} disabled={busy || !raw.trim()}>
                {busy ? "Reading…" : deep ? "Ingest with Tier 2" : "Ingest"}
              </Btn>
            </div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
              Always run Tier 2, slower and costs more
            </label>
            {busy && startedAt && (
              <p className="font-mono text-xs text-muted-foreground">
                {msg ?? (deep ? "Heuristic, Tier 1, Tier 2" : "Heuristic, Tier 1, gates")},{" "}
                {Math.max(1, Math.round((nowTick - startedAt) / 1000))}s
              </p>
            )}
            {msg && !busy && (
              <p
                aria-live="polite"
                className={cn(
                  "rounded-md px-3 py-2 text-sm [overflow-wrap:anywhere]",
                  failed ? "bg-destructive/10 text-destructive" : "bg-selected text-foreground",
                )}
              >
                {msg}
              </p>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Read by {svc.tier1.label}, then {svc.tier2.label} when needed. If no AI provider
              answers, the built-in heuristic reads the dispatch and the candidate is marked
              degraded.
            </p>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

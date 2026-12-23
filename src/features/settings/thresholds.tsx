import { useEffect, useState } from "react";
import type { AIProviderSettings } from "@/shared/contracts/ai";
import type { ReadingCounts } from "@/shared/contracts/store";
import { fetchReadingCounts } from "@/shared/infra/storage/store.functions";
import { ThresholdScale } from "@/shared/ui/confidence";
import { DataTable } from "@/shared/ui/data-table";
import { Panel } from "@/shared/ui/primitives";
import { effectOf, THRESHOLDS } from "./threshold-effect";

/** What was counted: the counts, null without a server database, or why they could not be read. */
type Counted = ReadingCounts | null | { error: string } | undefined;

/** The confidences that decide what happens to a post, with how many stored readings each one takes. */
export function Thresholds({ settings }: { settings: AIProviderSettings }) {
  const [counts, setCounts] = useState<Counted>();
  useEffect(() => {
    let active = true;
    // Deferred so a transport that fails synchronously still lands in the error state.
    void Promise.resolve()
      .then(() => fetchReadingCounts())
      .then(
        (c) => active && setCounts(c),
        (e: unknown) => active && setCounts({ error: e instanceof Error ? e.message : String(e) }),
      );
    return () => {
      active = false;
    };
  }, []);
  const known = counts && !("error" in counts) ? counts : null;
  return (
    <Panel
      id="thresholds"
      title="Extraction thresholds"
      right={
        <span className="text-xs text-muted-foreground">
          Set in the code, used by the scheduled sync and manual intake
        </span>
      }
    >
      <div className="space-y-5">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Each post gets a confidence from 0 to 1 when it is read. Where it lands decides what
          happens next; anything not dropped, merged or added stays in the intake queue
        </p>
        <ThresholdScale
          label="Confidence thresholds that route an extracted post"
          stops={[
            { at: settings.autoDiscardThreshold, label: "dropped below" },
            { at: settings.escalationThreshold, label: "tier 2 below" },
            { at: settings.autoMergeThreshold, label: "merge from" },
            { at: settings.autoPromoteThreshold, label: "new from" },
          ]}
        />
        <DataTable
          bare
          label="Extraction thresholds"
          cardLayout="stacked"
          rows={THRESHOLDS}
          rowKey={(t) => t.key}
          columns={[
            { id: "label", header: "Threshold", cell: (t) => t.label },
            {
              id: "does",
              header: "What it does",
              inCard: "line",
              cell: (t) => <span className="text-muted-foreground">{t.does}</span>,
            },
            {
              id: "effect",
              header: "On the readings stored now",
              inCard: "line",
              cell: (t) =>
                known ? (
                  effectOf(t.key, settings[t.key], known)
                ) : (
                  <span className="text-muted-foreground">
                    {counts === undefined
                      ? "Counting…"
                      : counts === null
                        ? "Needs the server database"
                        : "Could not be counted"}
                  </span>
                ),
            },
            {
              id: "value",
              header: "Value",
              inCard: "aside",
              align: "right",
              cell: (t) => <span className="font-mono tabular-nums">{settings[t.key]}</span>,
            },
          ]}
        />
        {counts && "error" in counts && (
          <p role="alert" className="text-xs text-destructive">
            The stored readings could not be counted: {counts.error}
          </p>
        )}
        {known && (
          <p className="max-w-3xl text-xs text-muted-foreground">
            {known.total.toLocaleString("en-US")} readings are stored, by the confidence of the last
            time each was read. Posts dropped without a system&apos;s name are not stored as
            readings, and other checks can still stop a merge or a new system, so these are the
            readings the threshold lets through, not what was done with them.
          </p>
        )}
      </div>
    </Panel>
  );
}

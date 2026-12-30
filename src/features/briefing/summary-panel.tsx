import { useMemo, useState } from "react";
import { Check, Clock3, Copy, FileText, RefreshCw, Sparkles } from "lucide-react";
import type { RawDispatch } from "@/entities/dispatch/types";
import { summaryBasis } from "@/features/briefing/summary-basis";
import type { ExecutiveSummary } from "@/features/briefing/use-executive-summary";
import { BRIEFING_SUMMARY_TIME } from "@/shared/contracts/briefing-summary";
import { useServices } from "@/shared/infra/use-services";
import { Collapsible } from "@/shared/ui/collapsible";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Btn, Panel, Tag } from "@/shared/ui/primitives";
import { SummaryText } from "@/shared/ui/summary-text";

/** Lines of the executive summary shown before "Show more". */
const BRIEFING_LINES = 9;

export function SummaryPanel({
  executive: { summary, shared, daily, missing, loading, generating, error, regenerate },
  dispatches,
  now,
}: {
  executive: ExecutiveSummary;
  dispatches: readonly RawDispatch[];
  now: number;
}) {
  const { settings, aiConfigured } = useServices();
  const [copied, setCopied] = useState(false);
  const [basisOpen, setBasisOpen] = useState(false);
  // One written after the page was opened is newer than the page's own clock.
  const basis = useMemo(
    () =>
      summary
        ? summaryBasis(summary.generatedAt, dispatches, Math.max(now, summary.generatedAt))
        : null,
    [summary, dispatches, now],
  );
  const CopyIcon = copied ? Check : Copy;

  return (
    <Panel
      icon={FileText}
      className="flex flex-col"
      contentClassName="flex flex-1 flex-col"
      title="Executive summary"
      right={
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Btn
            size="sm"
            variant="quiet"
            title={copied ? "Copied" : "Copy"}
            aria-label={copied ? "Copied" : "Copy"}
            disabled={!summary}
            onClick={async () => {
              if (!summary) return;
              try {
                await navigator.clipboard.writeText(summary.summary);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              } catch {
                /* clipboard may be unavailable */
              }
            }}
          >
            <CopyIcon className="size-3.5" aria-hidden />
            <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
          </Btn>
          <Btn
            variant="ghost"
            size="sm"
            className="border-input"
            aria-label={generating ? "Regenerating…" : "Regenerate"}
            title={generating ? "Regenerating…" : "Regenerate"}
            disabled={generating || loading}
            onClick={regenerate}
          >
            <RefreshCw className={generating ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden />
            <span className="hidden sm:inline">{generating ? "Regenerating…" : "Regenerate"}</span>
          </Btn>
        </div>
      }
    >
      {error && (
        <p className="mb-3 text-sm text-destructive" role="alert">
          {summary ? `Could not refresh the summary: ${error}` : error}
        </p>
      )}
      {summary ? (
        <Collapsible lines={BRIEFING_LINES} className="text-[.9375rem] leading-6">
          <SummaryText text={summary.summary} />
        </Collapsible>
      ) : missing && !generating ? (
        <p className="text-sm text-muted-foreground">
          No summary has been written yet.{" "}
          {daily && `One is written daily at ${BRIEFING_SUMMARY_TIME}. `}
          Regenerate writes one now.
        </p>
      ) : (
        !error && (
          <p className="animate-pulse font-mono text-sm text-muted-foreground">
            {generating ? "Compiling briefing…" : "Loading briefing…"}
          </p>
        )
      )}
      <div className="mt-auto pt-4">
        <div className="-mx-(--panel-pad) -mb-(--panel-pad) flex flex-wrap items-center justify-between gap-2 rounded-b-lg border-t bg-muted px-(--panel-pad) py-3 text-xs text-muted-foreground">
          {summary && (
            <DisclosureRow
              as="div"
              size="sm"
              className="flex-1 basis-64"
              title={
                <span className="text-xs font-normal text-muted-foreground">
                  <Clock3 className="mr-1 inline size-3.5" aria-hidden />
                  {basis?.text ?? "Summary details"}
                </span>
              }
              open={basisOpen}
              onToggle={() => setBasisOpen((o) => !o)}
            >
              <p className="text-xs text-muted-foreground">
                {shared ? "Shared summary" : "Summary"} generated{" "}
                {new Date(summary.generatedAt).toLocaleString()}
                {daily && ` · a new one is written daily at ${BRIEFING_SUMMARY_TIME}`}
              </p>
            </DisclosureRow>
          )}
          <Tag
            tone={aiConfigured ? "info" : "default"}
            mono={false}
            caps={false}
            className="text-xs"
          >
            <Sparkles aria-hidden className="size-3.5 shrink-0" />
            <span className="min-w-0">{aiConfigured ? settings.tier2Model : "Local engine"}</span>
          </Tag>
        </div>
      </div>
    </Panel>
  );
}

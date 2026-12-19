import { ChartNoAxesCombined } from "lucide-react";
import type { reportCoverage } from "./report-coverage";
import { SourceRef } from "@/shared/ui/links";
import { Panel } from "@/shared/ui/primitives";

export function SourceCoverage({ coverage }: { coverage: ReturnType<typeof reportCoverage> }) {
  const { reports, sources, thirdParty, unknown } = coverage;
  const stats = [
    [reports, "Reports"],
    [sources.length, "Sources"],
    [thirdParty, "Third-party sources"],
  ] as const;
  return (
    <Panel
      icon={ChartNoAxesCombined}
      title="Source coverage"
      right={<span className="font-mono text-xs text-muted-foreground">Loaded reports</span>}
    >
      <dl className="grid grid-cols-[1fr_1fr_1.5fr] gap-2">
        {stats.map(([n, label]) => (
          <div
            key={label}
            className="flex flex-col-reverse justify-end gap-1 not-first:border-l not-first:pl-3"
          >
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-mono text-2xl font-medium tracking-tight">{n}</dd>
          </div>
        ))}
      </dl>
      {unknown > 0 && <p className="mt-1 text-xs text-muted-foreground">{unknown} unclassified</p>}
      <p className="mt-2 text-xs text-muted-foreground">
        {coverage.specSources} distinct source reference{coverage.specSources === 1 ? "" : "s"}{" "}
        across all specifications
      </p>
      {sources.length > 0 && (
        <ul
          aria-label="Reporting outlets"
          className="mt-3 max-h-36 overflow-y-auto border-t border-border pt-2 font-mono text-xs"
        >
          {sources.map(({ key, post }) => (
            <li key={key}>
              <SourceRef
                source={post.sourceName}
                href={/^https?:\/\//i.test(post.url) ? post.url : undefined}
              />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

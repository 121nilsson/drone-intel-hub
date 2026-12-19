import { useState } from "react";
import { ChartPie } from "lucide-react";
import { DOMAINS, type Domain } from "@/entities/drone/types";
import { DataTable } from "@/shared/ui/data-table";
import { Segmented } from "@/shared/ui/primitives";
import { BriefingPanel } from "./briefing-panel";

const colors: Record<Domain, string> = {
  Air: "text-lime-700 dark:text-primary",
  Land: "text-blue-600 dark:text-chart-3",
  Sea: "text-teal-600 dark:text-teal-400",
  Multi: "text-violet-500 dark:text-violet-400",
};

type SystemDomain = { domain: Domain };

export function DomainCoverage({
  systems,
  reported,
}: {
  systems: readonly SystemDomain[];
  reported: readonly { drone: SystemDomain }[];
}) {
  const [measure, setMeasure] = useState<"week" | "all">("week");
  const catalog = measure === "all";
  const rows = DOMAINS.map((domain) => ({
    domain,
    week: reported.filter(({ drone }) => drone.domain === domain).length,
    all: systems.filter((d) => d.domain === domain).length,
  }));
  const total = catalog ? systems.length : reported.length;

  return (
    <BriefingPanel
      icon={ChartPie}
      title="Domain coverage"
      right={
        <Segmented
          label="Domain coverage period"
          value={measure}
          options={[
            { value: "week", label: "7 days" },
            { value: "all", label: "Catalog" },
          ]}
          onChange={setMeasure}
        />
      }
      className="flex flex-col"
      contentClassName="flex flex-1 flex-col items-center justify-evenly gap-3 pb-2 sm:flex-row sm:gap-8 lg:flex-col lg:gap-3"
    >
      <figure className="relative grid size-38 shrink-0 place-items-center text-center">
        <svg
          viewBox="0 0 160 160"
          aria-hidden="true"
          className="absolute inset-0 -rotate-90 fill-none stroke-current stroke-[19]"
        >
          <circle cx="80" cy="80" r="68" className="text-secondary" />
          {rows.map((row, i) => {
            const value = row[measure];
            if (!value || !total) return null;
            const share = (value * 100) / total;
            const start = (rows.slice(0, i).reduce((sum, r) => sum + r[measure], 0) * 100) / total;
            // Scale the separator down for small slices so a single system remains visible.
            const gap = value === total ? 0 : Math.min(0.65, share / 5);
            return (
              <circle
                key={row.domain}
                cx="80"
                cy="80"
                r="68"
                className={colors[row.domain]}
                pathLength={100}
                strokeDasharray={`${share - gap} 100`}
                strokeDashoffset={-start - gap / 2}
              />
            );
          })}
        </svg>
        <figcaption className="text-xs text-muted-foreground" aria-live="polite">
          <span className="block font-mono text-2xl font-semibold tracking-tight text-foreground">
            {total.toLocaleString("en-US")}
          </span>
          {catalog ? "In catalog" : "Reported"}
        </figcaption>
      </figure>
      <div className="w-full min-w-0">
        <DataTable
          bare
          cards={false}
          rows={rows}
          label="Systems by domain"
          rowKey={(row) => row.domain}
          columns={[
            {
              id: "domain",
              header: "Domain",
              className: "font-medium py-2",
              cell: ({ domain }) => (
                <span className="inline-flex items-center gap-2">
                  <span className={colors[domain]}>
                    <span className="block size-2.5 rounded-full bg-current" />
                  </span>
                  {domain}
                </span>
              ),
            },
            {
              id: "week",
              header: (
                <span>
                  {" "}
                  <span className="hidden sm:inline">Reported / </span>7d
                </span>
              ),
              align: "right",
              className: catalog
                ? "py-2 font-mono text-muted-foreground"
                : "py-2 font-mono font-semibold",
              cell: (row) => row.week,
            },
            {
              id: "all",
              header: "Catalog",
              align: "right",
              className: catalog
                ? "py-2 font-mono font-semibold"
                : "py-2 font-mono text-muted-foreground",
              cell: (row) => row.all,
            },
          ]}
        />
      </div>
    </BriefingPanel>
  );
}

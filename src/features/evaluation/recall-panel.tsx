import { useState } from "react";
import { wilson } from "@/entities/drone/wilson";
import type { MissingSystem, Ratio, RecallRow } from "@/entities/drone/recall";
import type { RecallView } from "@/shared/infra/evaluation/recall.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct } from "@/shared/ui/format";
import { EmptyNote, Panel, Segmented, Sparkline, Tag, Eyebrow } from "@/shared/ui/primitives";
import type { Loaded } from "./use-evaluation-history";

/** A rate is never shown without the count it comes from; no denominator, no rate. */
function Rate({ r, atLeast = false }: { r: Ratio; atLeast?: boolean }) {
  if (r.ratio === null) return <span className="text-muted-foreground">no systems</span>;
  return (
    <span className="font-mono">
      {atLeast ? "≥ " : ""}
      {pct(r.ratio)}{" "}
      <span className="text-muted-foreground">
        ({r.num}/{r.den})
      </span>
    </span>
  );
}

/** A count. A zero is a measurement, so a card shows it too. */
const count = (id: string, header: string, n: (r: RecallRow) => number): Column<RecallRow> => ({
  id,
  header,
  align: "right",
  cell: n,
});

function columns(first: string): Column<RecallRow>[] {
  return [
    { id: "key", header: first, cell: (r) => <span className="font-mono">{r.key}</span> },
    { id: "recall", header: "Catalogued", cell: (r) => <Rate r={r.recall} /> },
    { id: "seen", header: "Seen", cell: (r) => <Rate r={r.seen} atLeast={r.missing > 0} /> },
    count("import", "By import", (r) => r.catalogued_by_import),
    count("snc", "Seen, no entry", (r) => r.seen_not_catalogued),
    count("never", "Never seen", (r) => r.never_seen),
    count("unknown", "Unknown", (r) => r.missing),
  ];
}

type OutcomeFilter = "all" | MissingSystem["outcome"];

const OUTCOME_LABEL: Record<MissingSystem["outcome"], string> = {
  seen_not_catalogued: "seen, no entry",
  never_seen: "never seen",
  missing: "archive unknown",
};

/** How many of the systems that exist the catalogue has found by itself: the page's first number. */
export function RecallPanel({ view }: { view: Loaded<RecallView> }) {
  const [filter, setFilter] = useState<OutcomeFilter>("all");

  const caption = (
    <p className="mt-3 text-xs text-muted-foreground">
      Measured against the Wikidata and Wikipedia list of Ukrainian and Russian unmanned systems,
      weekly. Catalogued counts what the pipeline found itself; entries the reference import created
      are shown apart and are not recall. Seen means a stored post names the system, so a system
      that is seen but has no entry is a pipeline miss, and one that is never seen is a collection
      miss. An irrelevant post has its text emptied after 14 days, so never seen means never in a
      post that was kept or is still within those 14 days. The missing list is what the
      gap-collection loop reads: it searches for the never-seen systems and re-queues the seen ones.
      This panel changes nothing.
    </p>
  );

  if (view === "failed") {
    return (
      <Panel title="How much of what exists is in the catalogue">
        <EmptyNote>The recall report could not be loaded.</EmptyNote>
      </Panel>
    );
  }
  if (view === "loading") {
    return (
      <Panel title="How much of what exists is in the catalogue">
        <EmptyNote>Loading...</EmptyNote>
      </Panel>
    );
  }
  const report = view.latest;
  if (!report) {
    return (
      <Panel title="How much of what exists is in the catalogue">
        <EmptyNote>
          No recall report yet. The weekly job stores one when the reference loads.
        </EmptyNote>
        {caption}
      </Panel>
    );
  }

  const o = report.overall;
  const rows = view.missing.filter((m) => filter === "all" || m.outcome === filter);
  const rates = view.trend
    .map((t) => t.overall.recall.ratio)
    .filter((r): r is number => r !== null);
  const missingColumns: Column<MissingSystem>[] = [
    {
      id: "name",
      header: "System",
      cell: (m) => (
        <a
          href={`https://www.wikidata.org/wiki/${m.qid}`}
          target="_blank"
          rel="noreferrer"
          className="text-primary hover:underline"
        >
          {m.name}
        </a>
      ),
    },
    { id: "origin", header: "Origin", cell: (m) => <span className="font-mono">{m.origin}</span> },
    { id: "year", header: "Year", cell: (m) => m.inceptionYear ?? "unknown" },
    {
      id: "outcome",
      header: "Outcome",
      inCard: "aside",
      cell: (m) => (
        <Tag tone={m.outcome === "seen_not_catalogued" ? "warning" : "muted"} mono>
          {OUTCOME_LABEL[m.outcome]}
        </Tag>
      ),
    },
  ];

  return (
    <Panel
      title="How much of what exists is in the catalogue"
      right={
        <span className="font-mono text-2xs text-muted-foreground">
          {new Date(report.generatedAt).toLocaleDateString()}
        </span>
      }
    >
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 text-sm">
        <div className="basis-full">
          <Eyebrow>Found by the system itself</Eyebrow>
          {o.recall.ratio === null ? (
            <p className="text-sm text-muted-foreground">No systems to compare with.</p>
          ) : (
            <>
              <p className="text-3xl font-semibold tabular-nums">{pct(o.recall.ratio)}</p>
              <p className="font-mono text-xs text-muted-foreground">
                {o.recall.num} of {o.recall.den} systems,{" "}
                {pct(wilson(o.recall.num, o.recall.den).lower)} to{" "}
                {pct(wilson(o.recall.num, o.recall.den).upper)} at 95 %
              </p>
            </>
          )}
        </div>
        <div>
          <div className="font-mono text-2xs uppercase tracking-wider text-muted-foreground">
            Seen in the archive
          </div>
          <Rate r={o.seen} atLeast={o.missing > 0} />
        </div>
        <div>
          <div className="font-mono text-2xs uppercase tracking-wider text-muted-foreground">
            Catalogued by import
          </div>
          <span className="font-mono">
            {o.catalogued_by_import}/{o.total}
          </span>
        </div>
        {rates.length > 1 && (
          <div className="flex items-center gap-2">
            <Sparkline values={rates} width={100} height={22} />
            <span className="font-mono text-2xs text-muted-foreground">{rates.length} runs</span>
          </div>
        )}
      </div>
      {report.truncated && (
        <p className="mt-2 text-xs text-warning">
          The reference list hit its row limit, so more systems exist than were compared.
        </p>
      )}
      {!report.archive.answered && (
        <p className="mt-2 text-xs text-warning">
          The archive could not be asked, so missing systems are not split into seen and never seen;
          the seen rate is a lower bound.
        </p>
      )}

      <div className="mt-4 space-y-4">
        <DataTable
          label="Recall by country of origin"
          bare
          cardLayout="grid"
          columns={columns("Origin")}
          rows={report.byCountry}
          rowKey={(r) => r.key}
        />
        <DataTable
          label="Recall by inception"
          bare
          cardLayout="grid"
          columns={columns("Inception")}
          rows={report.byInception.filter((r) => r.total > 0)}
          rowKey={(r) => r.key}
        />
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <Eyebrow as="h3">Missing systems ({rows.length})</Eyebrow>
        <Segmented<OutcomeFilter>
          label="Filter missing systems by outcome"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "all" },
            { value: "seen_not_catalogued", label: "seen, no entry" },
            { value: "never_seen", label: "never seen" },
            { value: "missing", label: "unknown" },
          ]}
        />
      </div>
      {rows.length === 0 ? (
        <EmptyNote className="mt-2">Nothing missing in this view.</EmptyNote>
      ) : (
        <div className="mt-2">
          <DataTable
            label="Missing systems"
            bare
            columns={missingColumns}
            rows={rows}
            rowKey={(m) => m.qid}
          />
        </div>
      )}
      {caption}
    </Panel>
  );
}

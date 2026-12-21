import { useState } from "react";
import { toast } from "sonner";
import { ChipButton, ListRow, Num, Segmented, StandingTag, Tag } from "@/shared/ui/primitives";
import { SearchInput } from "@/shared/ui/fields";
import { FileDropZone } from "@/shared/ui/file-drop-zone";
import { FilterLayout, ActiveFilters, FacetGroup, FilterChip } from "@/shared/ui/filters";
import { DisclosureButton, DisclosureRow } from "@/shared/ui/disclosure-row";
import { DataTable, RowCard, type Column } from "@/shared/ui/data-table";
const row = "flex flex-wrap items-center gap-3";
const note = (label: string) => toast("Preview · " + label);
const copy =
  "The archive groups reports by source and publication date. Open a row to compare the original wording with the summary. Each source keeps its own publication history. ";

export function Choices() {
  const [view, setView] = useState("Compact");
  const [flag, setFlag] = useState(true);
  return (
    <div className={row}>
      <Segmented
        label="Result display"
        value={view}
        onChange={setView}
        options={["Compact", "Cards"].map((value) => ({ value, label: value }))}
      />
      <FilterChip pressed={flag} onClick={() => setFlag(!flag)}>
        Flagged
      </FilterChip>
      <ChipButton onClick={() => note("Source")}>Example bulletin</ChipButton>
      <ChipButton dim onClick={() => note("Archive")}>
        Archive
      </ChipButton>
    </div>
  );
}
export function Search() {
  const [q, set] = useState("");
  return (
    <SearchInput label="Search sample" placeholder="Search reports" value={q} onChange={set} />
  );
}
export function Drop() {
  const [text, set] = useState("");
  return <FileDropZone value={text} onChange={set} label="Draft text" rows={3} />;
}
export function Filters() {
  const domains = ["Air", "Land", "Sea"];
  const [active, set] = useState(["Air"]);
  const toggle = (s: string) => set((a) => (a.includes(s) ? a.filter((x) => x !== s) : [...a, s]));
  const visible = active.length ? active : domains;
  return (
    <FilterLayout
      filters={<FacetGroup label="Domain" options={domains} value={active} onToggle={toggle} />}
      activeCount={active.length}
      onClear={() => set([])}
      resultLabel={visible.length + " results"}
    >
      <ActiveFilters
        filters={active.map((s) => ({ id: s, text: s, label: s, clear: () => toggle(s) }))}
        onClearAll={() => set([])}
      />
      <ul>
        {visible.map((s) => (
          <ListRow key={s} title={s + " bulletin"} meta={<Tag>{s}</Tag>} />
        ))}
      </ul>
    </FilterLayout>
  );
}
export function Disclosure() {
  const [open, set] = useState(false);
  const [more, show] = useState(false);
  return (
    <>
      <DisclosureRow
        as="div"
        open={open}
        onToggle={() => set(!open)}
        title="Evidence"
        count={2}
        meta="2 sources"
        description="Source notes"
      >
        {copy}
      </DisclosureRow>
      <DisclosureButton open={more} onToggle={() => show(!more)}>
        Method
      </DisclosureButton>
      {more && <p>{copy}</p>}
    </>
  );
}
export function Table() {
  const [asc, set] = useState(false);
  const rows = [
    { name: "Daily bulletin", n: 8 },
    { name: "Weekly digest", n: 3 },
  ].sort((a, b) => (asc ? a.n - b.n : b.n - a.n));
  const columns: Column<(typeof rows)[number]>[] = [
    { id: "name", header: "Source", cell: (r) => r.name },
    {
      id: "count",
      header: "Reports",
      align: "right",
      sort: { direction: asc ? "asc" : "desc", onSort: () => set(!asc) },
      cell: (r) => <Num>{r.n}</Num>,
    },
    {
      id: "state",
      header: "Standing",
      cell: (r) => <StandingTag state={r.n === 8 ? "disputed" : "unconfirmed"} />,
    },
  ];
  return (
    <>
      <div className="hidden md:block">
        <DataTable
          label="Sample reports"
          columns={columns}
          rows={rows}
          cards={false}
          rowKey={(r) => r.name}
        />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {(["inline", "stacked"] as const).map((layout) => (
          <div key={layout} className="min-w-0 space-y-2">
            <code className="text-xs text-muted-foreground">cardLayout="{layout}"</code>
            <div className="rounded-lg border p-3">
              <RowCard layout={layout} columns={columns} row={rows[0]!} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

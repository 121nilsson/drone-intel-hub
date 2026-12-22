import { useState, type ReactNode } from "react";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Btn, Segmented, StandingTag, Tag } from "@/shared/ui/primitives";

/**
 * The row types a list of records can take. A page picks one by what its rows hold; all of them are
 * one DataTable with roles on its columns, so none of them needs a layout of its own.
 */

const WIDTHS = [
  { value: "22rem", label: "Phone" },
  { value: "46rem", label: "Tablet" },
  { value: "100%", label: "Full" },
] as const;

type Width = (typeof WIDTHS)[number]["value"];

/** Shows an example at a chosen width: the table goes by this frame, not by the window. */
function Sized({ children, initial = "100%" }: { children: ReactNode; initial?: Width }) {
  const [width, setWidth] = useState<Width>(initial);
  return (
    <>
      <Segmented label="Frame width" value={width} options={WIDTHS} onChange={setWidth} />
      <div className="max-w-full" style={{ width }}>
        {children}
      </div>
    </>
  );
}

const mono = "font-mono text-xs";

interface Report {
  name: string;
  kind: string;
  figure: string;
  standing: "disputed" | "unconfirmed";
  seen: string;
}
const reports: Report[] = [
  {
    name: "Daily bulletin, long edition with appendix",
    kind: "Web",
    figure: "Range: 900 km",
    standing: "disputed",
    seen: "2 h ago",
  },
  {
    name: "Weekly digest",
    kind: "RSS",
    figure: "Top speed: 180 km/h",
    standing: "unconfirmed",
    seen: "3 d ago",
  },
];

export function Folded() {
  const [asc, set] = useState(true);
  const rows = [...reports].sort((a, b) => a.name.localeCompare(b.name) * (asc ? 1 : -1));
  const columns: Column<Report>[] = [
    {
      id: "name",
      header: "Source",
      sort: { direction: asc ? "asc" : "desc", onSort: () => set(!asc) },
      cell: (r) => <span className="font-medium">{r.name}</span>,
    },
    { id: "kind", header: "Kind", width: "5rem", className: mono, cell: (r) => r.kind },
    {
      id: "figure",
      header: "Headline figure",
      width: "34%",
      className: mono,
      cell: (r) => r.figure,
    },
    {
      id: "standing",
      header: "Standing",
      width: "9rem",
      cell: (r) => <StandingTag state={r.standing} />,
    },
    {
      id: "seen",
      header: "Seen",
      width: "6rem",
      inCard: "aside",
      className: `${mono} text-muted-foreground`,
      cell: (r) => r.seen,
    },
  ];
  return (
    <Sized>
      <DataTable
        label="Folded rows"
        tableFrom="3xl"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.name}
      />
    </Sized>
  );
}

const contracts = [
  {
    id: "a",
    who: "Example Works",
    amount: "12 M EUR",
    buyer: "Sample ministry, procurement agency",
    note: "Three sample systems with spare parts and training, delivered over two years.",
    source: "https://example.org/reports/2026/a-long-address-that-does-not-break",
  },
];

export function Event() {
  return (
    <Sized initial="22rem">
      <DataTable
        label="Event rows"
        tableFrom="4xl"
        rows={contracts}
        rowKey={(c) => c.id}
        columns={[
          { id: "who", header: "Company", cell: (c) => c.who },
          {
            id: "amount",
            header: "Amount",
            inCard: "aside",
            cell: (c) => <span className="font-mono text-primary">{c.amount}</span>,
          },
          { id: "buyer", header: "Buyer", inCard: "line", cell: (c) => c.buyer },
          {
            id: "note",
            header: "What was said",
            inCard: "line",
            cell: (c) => <span className="text-xs text-muted-foreground">{c.note}</span>,
          },
          {
            id: "source",
            header: "Source",
            inCard: "line",
            className: "min-w-40",
            cell: (c) => <span className={`block truncate ${mono}`}>{c.source}</span>,
          },
        ]}
      />
    </Sized>
  );
}

const groups = [
  { id: "a", group: "Range", asked: 312, wrong: 4, missed: 0, state: "Within" },
  { id: "b", group: "Payload", asked: 88, wrong: 0, missed: 7, state: "Too few" },
];

export function Measurement() {
  const count = (id: "wrong" | "missed", header: string): Column<(typeof groups)[number]> => ({
    id,
    header,
    align: "right",
    className: "font-mono",
    cell: (g) => g[id],
    cardCell: (g) => g[id] || null,
  });
  return (
    <Sized initial="46rem">
      <DataTable
        label="Measurement rows"
        cardLayout="grid"
        tableFrom="3xl"
        rows={groups}
        rowKey={(g) => g.id}
        columns={[
          { id: "group", header: "Attribute", cell: (g) => g.group },
          {
            id: "asked",
            header: "Asked",
            align: "right",
            className: "font-mono",
            cell: (g) => g.asked,
          },
          count("wrong", "Wrong"),
          count("missed", "Missed"),
          {
            id: "state",
            header: "State",
            inCard: "aside",
            cell: (g) => <Tag tone={g.state === "Within" ? "success" : "muted"}>{g.state}</Tag>,
          },
        ]}
      />
    </Sized>
  );
}

const days = Array.from({ length: 14 }, (_, i) => `12-${String(i + 1).padStart(2, "0")}`);

export function Matrix() {
  return (
    <Sized initial="46rem">
      <DataTable
        label="Matrix"
        cards={false}
        pinned
        minWidth="58rem"
        rows={["Extraction", "Verification", "Translation"]}
        rowKey={(r) => r}
        columns={[
          { id: "purpose", header: "Purpose", className: "font-medium", cell: (r) => r },
          ...days.map((d, i): Column<string> => ({
            id: d,
            header: d,
            align: "right",
            className: mono,
            cell: (r) => (r.length * (i + 3)) % 97,
          })),
        ]}
      />
    </Sized>
  );
}

const settings = [
  {
    id: "digest",
    what: "Collects the sample posts of a day into one digest. Off, each post is sent on its own.",
    on: true,
  },
  { id: "archive", what: "Keeps a copy of each sample post for thirty days.", on: false },
];

export function Setting() {
  return (
    <Sized initial="22rem">
      <DataTable
        label="Setting rows"
        tableFrom="3xl"
        rows={settings}
        rowKey={(s) => s.id}
        columns={[
          { id: "name", header: "Setting", cell: (s) => <span className="font-mono">{s.id}</span> },
          {
            id: "what",
            header: "What it does",
            inCard: "line",
            cell: (s) => <span className="text-xs text-muted-foreground">{s.what}</span>,
          },
          {
            id: "state",
            header: "State",
            inCard: "aside",
            cell: (s) => <Tag tone={s.on ? "success" : "warning"}>{s.on ? "on" : "off"}</Tag>,
          },
        ]}
      />
    </Sized>
  );
}

const parts = [
  { id: "engine", maker: "Example Motors", used: ["Alpha", "Bravo", "Charlie", "Delta", "Echo"] },
  { id: "camera", maker: "Sample Optics", used: ["Alpha", "Foxtrot"] },
];

export function Chips() {
  return (
    <Sized initial="46rem">
      <DataTable
        label="Rows with chips"
        tableFrom="4xl"
        rows={parts}
        rowKey={(p) => p.id}
        columns={[
          { id: "part", header: "Part", cell: (p) => p.id },
          { id: "maker", header: "Maker", cell: (p) => p.maker },
          {
            id: "n",
            header: "Systems",
            align: "right",
            inCard: "aside",
            cell: (p) => p.used.length,
            cardCell: (p) => <span className="font-mono">{p.used.length} systems</span>,
          },
          {
            id: "used",
            header: "Used by",
            inCard: "line",
            className: "min-w-56",
            cell: (p) => (
              <span className="flex flex-wrap gap-1">
                {p.used.map((u) => (
                  <Tag key={u}>{u}</Tag>
                ))}
              </span>
            ),
          },
        ]}
      />
    </Sized>
  );
}

export function Below() {
  const [open, setOpen] = useState("");
  return (
    <DataTable
      label="Rows with content below"
      tableFrom="xl"
      rows={reports}
      rowKey={(r) => r.name}
      columns={[
        { id: "name", header: "Source", cell: (r) => r.name },
        {
          id: "open",
          header: <span className="sr-only">Open</span>,
          inCard: "aside",
          align: "right",
          cell: (r) => (
            <Btn
              size="sm"
              variant="quiet"
              aria-expanded={open === r.name}
              onClick={() => setOpen(open === r.name ? "" : r.name)}
            >
              Details
            </Btn>
          ),
        },
      ]}
      below={(r) =>
        open === r.name ? <p className="inset-panel p-3 text-xs">{r.figure}</p> : null
      }
    />
  );
}

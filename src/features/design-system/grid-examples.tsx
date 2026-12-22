import { DataTable, type TableFrom } from "@/shared/ui/data-table";
import { ScrollFrame } from "@/shared/ui/scroll-frame";
import { Tag } from "@/shared/ui/primitives";
import type { Example } from "./examples";
import { Below, Chips, Event, Folded, Matrix, Measurement, Setting } from "./grid-demos";

const DAYS = Array.from({ length: 24 }, (_, i) => i + 1);

const STEPS: { from: TableFrom; rem: number; for: string }[] = [
  { from: "xl", rem: 36, for: "Two or three short columns" },
  { from: "2xl", rem: 42, for: "The default: four short columns" },
  { from: "3xl", rem: 48, for: "Five or six columns, or one with a sentence" },
  { from: "4xl", rem: 56, for: "A name, a figure and three or more short columns" },
  { from: "5xl", rem: 64, for: "Seven columns, or several with text" },
  { from: "6xl", rem: 72, for: "Eight columns or more, chips, or buttons on the row" },
];

export const grids: Example[] = [
  [
    "Which row to use",
    "Pick by what the row holds. All go through DataTable: the columns say their role, or the page passes its own card, and the table's own width decides between columns and cards.",
    <ul className="space-y-1.5">
      <li>
        <b>Folded row</b>: a name, a few short facts and a figure. Systems, Spec engine, Backup
        runs.
      </li>
      <li>
        <b>Event row</b>: who, how much, what was said, where. Contracts, Claims to look at.
      </li>
      <li>
        <b>Measurement row</b>: a name and several numbers. Error strata, cost, source health.
      </li>
      <li>
        <b>Matrix</b>: numbers that only mean something beside each other. Correlation, tokens per
        day.
      </li>
      <li>
        <b>Setting row</b>: a name, a sentence and a state or control. Switches, thresholds.
      </li>
      <li>
        <b>Row with chips</b>: a name and many links. Supply chain.
      </li>
    </ul>,
    true,
  ],
  [
    "DataTable · tableFrom",
    "The width of its own frame from which a table is drawn. Narrower than that, cards. A filter column or a panel in a panel counts, the window does not.",
    <DataTable
      label="Steps of tableFrom"
      tableFrom="xl"
      bare
      rows={STEPS}
      rowKey={(s) => s.from}
      columns={[
        { id: "from", header: "tableFrom", cell: (s) => <code>{s.from}</code> },
        {
          id: "rem",
          header: "Frame",
          align: "right",
          inCard: "aside",
          className: "whitespace-nowrap font-mono",
          cell: (s) => `${s.rem}rem`,
        },
        { id: "for", header: "For", inCard: "line", cell: (s) => s.for },
      ]}
    />,
  ],
  [
    "Column · inCard · cardCell",
    "Where a column goes in a card, and what it shows there.",
    <ul className="space-y-1.5">
      <li>
        <code>title</code>: names the row. The first column, unless another says so.
      </li>
      <li>
        <code>aside</code>: right of the title. A state, a date, an amount.
      </li>
      <li>
        <code>line</code>: a line of its own without a label. Sentences, chips, sources.
      </li>
      <li>
        <code>field</code>: a label and a value, the default.
      </li>
      <li>
        <code>none</code>: left out, when another column already says it.
      </li>
      <li>
        <code>cardCell</code>: another form for the card. Null leaves out a zero or a dash.
      </li>
    </ul>,
  ],
  [
    "Folded row",
    "The name keeps the line and at least 12rem; the short facts go under it. Sort buttons follow into the cards.",
    <Folded />,
    true,
  ],
  [
    "Event row",
    "The amount stands beside the name, the text gets the whole width, and an address stays on one line.",
    <Event />,
    true,
  ],
  [
    "Measurement row",
    'cardLayout="grid" puts two short values beside each other on a phone. A zero is left out there.',
    <Measurement />,
    true,
  ],
  [
    "Matrix · pinned",
    "Stays a table at every width: the first column is pinned, and the edge fades where more is hidden. On a phone, pass narrow to show one row at a time instead.",
    <Matrix />,
    true,
  ],
  [
    "Setting row",
    "Name and state on one line, the sentence under it. Selects and rare actions wait behind Edit on a phone.",
    <Setting />,
    true,
  ],
  [
    "Row with chips",
    "Chips get the whole width under the row, not a column one chip wide.",
    <Chips />,
    true,
  ],
  [
    "DataTable · below",
    "What opens from a row takes the table's whole width under it. A table inside a cell squeezes every other column.",
    <Below />,
  ],
  [
    "ScrollFrame",
    "A sideways scroller that says so: the edge with more behind it fades, and the arrow keys work.",
    <ScrollFrame label="Sample strip">
      <div className="flex w-max gap-2 py-1">
        {DAYS.map((d) => (
          <Tag key={d} mono>
            December {d}
          </Tag>
        ))}
      </div>
    </ScrollFrame>,
  ],
];

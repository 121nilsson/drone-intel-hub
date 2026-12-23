import type { ReactNode } from "react";
import { Check, Plus, Radio } from "lucide-react";
import { toast } from "sonner";
import {
  Btn,
  Card,
  CardGrid,
  EmptyNote,
  EmptyState,
  Eyebrow,
  ListRow,
  Loading,
  Num,
  PageFigures,
  Panel,
  StandingTag,
  Tag,
  Callout,
} from "@/shared/ui/primitives";
import { Field, Input, Select, Textarea } from "@/shared/ui/fields";
import { ExpandableText } from "@/shared/ui/expandable-text";
import { Collapsible } from "@/shared/ui/collapsible";
import { Prose } from "@/shared/ui/prose";
import { SummaryText } from "@/shared/ui/summary-text";
import { CountryBadge } from "@/shared/ui/country-badge";
import { TimeAgo } from "@/shared/ui/time-ago";
import { grouped, groupedSpread } from "@/shared/ui/format";
import { SectionNav } from "@/shared/ui/section-nav";
import { ThemeToggle } from "@/shared/ui/theme";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Choices, Search, Drop, Filters, Disclosure, Table } from "./interactive";

export type Example = readonly [
  name: string,
  description: string,
  preview: ReactNode,
  wide?: boolean,
];
const row = "flex flex-wrap items-center gap-3";
const note = (label: string) => toast("Preview · " + label);
const copy =
  "The archive groups reports by source and publication date. Open a row to compare the original wording with the summary. Each source keeps its own publication history. ";
const anchors = [
  { id: "sample-start", label: "Overview" },
  { id: "sample-notes", label: "Notes" },
];

export const foundations: Example[] = [
  [
    "Color tokens",
    "Select a swatch to copy its current CSS color value.",
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
      {[
        "background",
        "card",
        "muted",
        "secondary",
        "selected",
        "highlight",
        "foreground",
        "muted-foreground",
        "border",
        "input",
        "primary",
        "primary-hover",
        "primary-foreground",
        "ring",
        "success",
        "info",
        "warning",
        "destructive",
      ].map((t) => (
        <div key={t}>
          <Btn
            variant="ghost"
            className="mb-1 h-12 w-full border-border"
            aria-label={"Copy --" + t}
            onClick={async () => {
              const value = getComputedStyle(document.documentElement)
                .getPropertyValue("--" + t)
                .trim();
              try {
                await navigator.clipboard.writeText(value);
                toast.success("Copied " + value);
              } catch {
                toast("--" + t + " = " + value);
              }
            }}
            style={{ backgroundColor: "var(--" + t + ")" }}
          />
          <code className="text-xs">--{t}</code>
        </div>
      ))}
    </div>,
    true,
  ],
  [
    "PageTitle · Eyebrow · Num",
    "The page heading above uses PageTitle. Eyebrows label groups. Numbers align in columns.",
    <>
      <div className={row}>
        {(["muted", "primary", "accent", "danger"] as const).map((t) => (
          <Eyebrow key={t} tone={t}>
            {t}
          </Eyebrow>
        ))}
      </div>
      <p className="text-xl font-semibold">Source coverage</p>
      <p>Work Sans for reading</p>
      <Num>0123456789 · 72.5%</Num>
    </>,
  ],
  [
    "PageFigures",
    "Settings and Operations pair each figure with a short label.",
    <PageFigures
      items={[
        { label: "Sources", value: 24 },
        { label: "Reports", value: 128 },
        { label: "Coverage", value: "82%" },
      ]}
    />,
  ],
  [
    "Tag",
    "Tones, uppercase labels and monospace identifiers.",
    <div className={row}>
      {(
        ["default", "primary", "accent", "danger", "success", "warning", "info", "muted"] as const
      ).map((t) => (
        <Tag key={t} tone={t}>
          {t}
        </Tag>
      ))}
      <Tag caps>Air</Tag>
      <Tag mono>REF-024</Tag>
    </div>,
  ],
  [
    "StandingTag · grouped",
    "What stands beside a figure that is not settled. A confirmed figure carries no mark. Thousands have a separator everywhere.",
    <>
      <div className={row}>
        <StandingTag state="disputed" />
        <StandingTag state="unconfirmed" />
      </div>
      <p className="text-sm">
        {grouped("2000 km")}{" "}
        <span className="text-muted-foreground">spread {groupedSpread("1800–2500")}</span>
      </p>
    </>,
  ],
  [
    "CountryBadge · TimeAgo",
    "Origin codes and publication dates. Hover over the date for the exact time.",
    <div className={row}>
      <CountryBadge code="SE" showCode />
      <CountryBadge code="GB" />
      <TimeAgo iso="2025-03-01T10:00:00Z" />
    </div>,
  ],
  [
    "Prose · SummaryText",
    "External text and a formatted briefing summary.",
    <Prose>
      <SummaryText text={"**Weekly overview**\n\n- Two new reports\n- One updated entry"} />
    </Prose>,
  ],
];

export const controls: Example[] = [
  [
    "Btn",
    "All five variants, small and icon sizes, and a disabled button.",
    <div className={row}>
      {(["primary", "ghost", "quiet", "link", "danger"] as const).map((v) => (
        <Btn key={v} variant={v} onClick={() => note(v)}>
          {v}
        </Btn>
      ))}
      <Btn size="sm" onClick={() => note("Done")}>
        <Check className="size-4" />
        Done
      </Btn>
      <Btn variant="ghost" size="icon" aria-label="Add sample" onClick={() => note("Add")}>
        <Plus className="size-4" />
      </Btn>
      <Btn disabled>Disabled</Btn>
    </div>,
  ],
  [
    "Segmented · FilterChip · ChipButton",
    "Catalog views, filter states and source shortcuts.",
    <Choices />,
  ],
  [
    "Field · Input · Textarea",
    "A label, hint, editable text and disabled state.",
    <>
      <Field label="Name" hint="Example data only">
        {(id) => <Input id={id} defaultValue="Example bulletin" />}
      </Field>
      <Input aria-label="Read only sample" disabled value="Managed by the server" />
      <Textarea aria-label="Notes" placeholder="Notes" rows={2} />
    </>,
  ],
  [
    "SearchInput · Select",
    "A search field with a clear action and both select sizes.",
    <>
      <Search />
      <div className={row}>
        {(["md", "sm"] as const).map((size) => (
          <Select key={size} size={size} aria-label={"Sort " + size}>
            <option>Recently updated</option>
            <option>Alphabetical</option>
          </Select>
        ))}
      </div>
    </>,
  ],
  [
    "FileDropZone",
    "Intake accepts pasted text or a local file. This draft stays on this page.",
    <Drop />,
  ],
  [
    "Switch · Tabs",
    "Source settings and watchlist navigation.",
    <>
      <label className={row}>
        <Switch defaultChecked />
        Auto
      </label>
      <Tabs defaultValue="watch">
        <TabsList>
          <TabsTrigger value="watch">Watchlist</TabsTrigger>
          <TabsTrigger value="collection">Collection</TabsTrigger>
        </TabsList>
        <TabsContent value="watch">Monitored sources</TabsContent>
        <TabsContent value="collection">Collection settings</TabsContent>
      </Tabs>
    </>,
  ],
  [
    "FilterLayout · FacetGroup · ActiveFilters",
    "Catalog and Procurement use a sidebar on desktop and a sheet on phones.",
    <Filters />,
    true,
  ],
];

export const layout: Example[] = [
  [
    "Panel",
    "A title, optional icon and a right-aligned summary.",
    <Panel title="Monitored sources" icon={Radio} right={<Tag>12</Tag>}>
      Last sync completed.
    </Panel>,
  ],
  [
    "CardGrid · Card",
    "Two cards, including an interactive surface.",
    <CardGrid>
      <Card>Default</Card>
      <Card interactive>
        <Btn variant="link" onClick={() => note("Selected")}>
          Interactive →
        </Btn>
      </Card>
    </CardGrid>,
  ],
  [
    "ListRow",
    "Inline metadata and a stacked row with supporting text.",
    <ul>
      <ListRow title="Weekly digest" subtitle="Archive" meta={<Tag>RSS</Tag>} />
      <ListRow stack title="Daily bulletin" below="Updated this morning" meta={<Tag>Web</Tag>} />
    </ul>,
  ],
  [
    "DisclosureRow · DisclosureButton · DisclosureChevron",
    "Open either row to inspect the expanded state.",
    <Disclosure />,
  ],
  [
    "ExpandableText · Collapsible",
    "Long quotations and multi-line content.",
    <>
      <ExpandableText text={copy.repeat(3)} clamp={2} />
      <Collapsible lines={2}>{copy.repeat(3)}</Collapsible>
    </>,
  ],
  [
    "AppShell · DesktopNav · MobileNav · MobileDrawer · CommandSearch · ThemeToggle",
    "Use the live header for menus and search. ThemeChoice and DensityToggle above update this browser’s display.",
    <ThemeToggle />,
  ],
  [
    "SectionNav",
    "Sticky jump links used in Settings and Autonomy.",
    <>
      <SectionNav sections={anchors} label="Example sections" />
      <p className="scroll-mt-44" id="sample-start">
        Overview
      </p>
      <p className="scroll-mt-44" id="sample-notes">
        Notes
      </p>
    </>,
  ],
  [
    "DataTable · RowCard",
    "Sort by Reports. Compare the three ways a card lays out its values; the Grids group shows when to use which.",
    <Table />,
    true,
  ],
];

export const feedback: Example[] = [
  [
    "Callout",
    "Primary, attention and destructive states.",
    <>
      {(["primary", "accent", "danger"] as const).map((t) => (
        <Callout
          key={t}
          title={{ primary: "New reports", accent: "Partial coverage", danger: "Sync failed" }[t]}
          tone={t}
          action="Details"
          onClick={() => note(t)}
        />
      ))}
    </>,
  ],
  [
    "EmptyState · EmptyNote",
    "A whole list without results and a quiet inline message.",
    <>
      <EmptyState
        action={
          <Btn size="sm" variant="ghost" onClick={() => note("Clear filters")}>
            Clear filters
          </Btn>
        }
      >
        No matching sources.
      </EmptyState>
      <EmptyNote>No reports this week.</EmptyNote>
    </>,
  ],
  ["Loading", "Progress with a contextual label.", <Loading label="Loading reports…" />],
  [
    "ThemedToaster · Sonner",
    "Transient feedback in the active theme.",
    <div className={row}>
      <Btn onClick={() => toast.success("Example saved")}>Success</Btn>
      <Btn variant="ghost" onClick={() => toast.error("Example error")}>
        Error
      </Btn>
    </div>,
  ],
];

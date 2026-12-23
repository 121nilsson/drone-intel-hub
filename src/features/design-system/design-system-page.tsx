import { Link } from "@tanstack/react-router";
import { useState, useRef } from "react";
import { buttonClass } from "@/shared/ui/button-class";
import { DensityToggle } from "@/shared/ui/density";
import { ThemeChoice } from "@/shared/ui/theme";
import { SearchInput, Select } from "@/shared/ui/fields";
import { Btn, EmptyState, PageTitle, Panel, Tag } from "@/shared/ui/primitives";
import { controls, feedback, foundations, layout, type Example } from "./examples";
import { data } from "./data-examples";
import { grids } from "./grid-examples";
import { lists } from "./list-examples";
import { library } from "./library";
import { maps } from "./map-examples";
const groups: Record<string, Example[]> = {
  Foundations: foundations,
  Controls: controls,
  Layout: layout,
  Grids: grids,
  Lists: lists,
  Feedback: feedback,
  "Data & evidence": data,
  "Maps & rows": maps,
  "UI library": library,
};

export function DesignSystemPage() {
  const [query, search] = useState("");
  const [group, select] = useState("");
  const start = useRef<HTMLDivElement>(null);
  function showFirstResult() {
    const top = start.current?.getBoundingClientRect().top;
    if (top !== undefined && top < 0) start.current?.scrollIntoView();
  }
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = Object.entries(groups)
    .filter(([name]) => !group || group === name)
    .map(([name, items]) => ({
      name,
      items: items.filter(([title, description]) =>
        terms.every((t) => (name + " " + title + " " + description).toLowerCase().includes(t)),
      ),
    }))
    .filter((g) => g.items.length);
  const count = matches.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="space-y-5">
      <PageTitle
        subtitle="Explore shared components with sample data. Theme and density changes are saved in this browser."
        aside={
          <Link className={buttonClass({ variant: "link" })} to="/settings" hash="appearance">
            ← Settings
          </Link>
        }
      >
        Design system
      </PageTitle>
      <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
        <div className="space-y-1">
          <h2 className="text-sm text-muted-foreground">Theme</h2>
          <ThemeChoice />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm text-muted-foreground">Density</h2>
          <DensityToggle />
        </div>
      </div>
      <div ref={start} className="scroll-mt-(--app-header-height) !mt-0" />
      <div className="sticky top-(--app-header-height) z-30 grid grid-cols-[1fr_auto] items-center gap-2 border-y bg-background py-3 sm:grid-cols-[1fr_14rem_auto]">
        <SearchInput
          className="col-span-2 sm:col-span-1"
          value={query}
          onChange={(value) => {
            showFirstResult();
            search(value);
          }}
          label="Find components"
          placeholder="Search components or usage…"
        />
        <Select
          aria-label="Component group"
          value={group}
          onChange={(e) => {
            showFirstResult();
            select(e.target.value);
          }}
        >
          <option value="">All groups</option>
          {Object.keys(groups).map((g) => (
            <option key={g}>{g}</option>
          ))}
        </Select>
        <span role="status" className="whitespace-nowrap text-sm text-muted-foreground">
          {count} {count === 1 ? "example" : "examples"}
        </span>
      </div>
      {!count && (
        <EmptyState
          action={
            <Btn
              variant="ghost"
              onClick={() => {
                search("");
                select("");
              }}
            >
              Clear filters
            </Btn>
          }
        >
          No matching components.
        </EmptyState>
      )}
      {matches.map(({ name, items }) => (
        <section key={name} className="space-y-3">
          <h2 className="flex items-center gap-3 text-xl font-semibold tracking-tight">
            {name} <Tag mono>{items.length}</Tag>
          </h2>
          {name === "UI library" && (
            <p className="text-sm text-muted-foreground">
              Building blocks from src/components/ui, including components currently unused in the
              app.
            </p>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {items.map(([title, description, preview, wide]) => (
              <Panel
                key={title}
                className={wide ? "lg:col-span-2" : ""}
                contentClassName="space-y-4 text-sm"
              >
                <div className="space-y-1 border-b pb-3">
                  <h3 className="font-mono text-sm font-semibold">{title}</h3>
                  <p className="text-sm text-muted-foreground">{description}</p>
                </div>
                {preview}
              </Panel>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

import { useMemo, useState } from "react";
import { consensus } from "@/entities/drone/consensus";
import { familyFigures, familyGroups, familyHeadlines } from "@/entities/drone/family-figures";
import { groupSpecs, topSpecs } from "@/entities/drone/spec-groups";
import { locateClaim, specIdentity } from "@/entities/drone/claim-review";
import { type Drone, type SpecAttribute } from "@/entities/drone/types";
import { ConfidenceTag, Tag, Eyebrow, StandingTag } from "@/shared/ui/primitives";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { displayUnit } from "@/entities/normalization/units";
import { KeyFigures } from "./key-figures";
import { ClaimChip } from "./claim-chip";
import { rangeText } from "./family-figures-text";
import { VariantLines } from "./family-figures-view";
import { asOf, previously, stepSources, useConsensusOptions } from "./figure-change";
import { OwnSideTag } from "./source-profile-tag";
import { supportDetail } from "./source-profiles";
import { ProvenanceSheet } from "./provenance-sheet";
import type { ClaimSelection } from "./provenance-types";

/** "min–max" when the claims disagree on the figure, else empty. */
// The spread between point readings only: the envelope (min–max) mixes ranges and bounds, and
// would show a source's range that no source stated.
function spread(c: ReturnType<typeof consensus>): string {
  return c.observedSpread ? `${c.observedSpread.min}–${c.observedSpread.max}` : "";
}

/** What each source stated as a range or bound, one line per source: never merged into one range. */
function statedRanges(c: ReturnType<typeof consensus>): string[] {
  return (c.explicitRanges ?? []).map((r) => {
    const unit = displayUnit(r.canonicalUnit);
    const outlet = r.source.split(" · ")[0] ?? r.source;
    const figure =
      r.min !== undefined && r.max !== undefined
        ? `${r.min}–${r.max}`
        : r.max !== undefined
          ? `≤${r.max}`
          : `≥${r.min}`;
    return `${outlet}: ${figure} ${unit}`;
  });
}

function liveSelection(drone: Drone, sel: ClaimSelection): ClaimSelection | null {
  const found = locateClaim(drone, sel.spec.key, sel.claim);
  return found && specIdentity(found.spec) === specIdentity(sel.spec) ? found : null;
}

/**
 * The consensus table. A family (Geran) reports its variants' figures - a range and one line per
 * variant - and keeps the figures filed on the family itself in a section of their own, with no
 * consensus headline: the piston and the jet reported under one name are not one aircraft's speed.
 * Any other entry, and a family none of whose variants holds a figure, gets the plain table.
 */
export function SpecTable({
  drone,
  catalog = [],
  preview = false,
}: {
  drone: Drone;
  catalog?: readonly Drone[];
  preview?: boolean;
}) {
  const options = useConsensusOptions(drone);
  const family = useMemo(() => familyFigures(drone, catalog, options), [drone, catalog, options]);
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(new Set());
  const toggleLine = (key: string) =>
    setOpenLines((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  if (!family) return <OwnSpecTable drone={drone} preview={preview} />;
  if (preview)
    return (
      <section aria-label="Figures by variant">
        <p className="font-mono text-xs uppercase text-muted-foreground">By variant</p>
        <div className="mt-2 space-y-2">
          {Array.from(
            new Set([
              ...familyHeadlines(family, 7),
              ...familyGroups(family).flatMap((g) => g.attributes),
            ]),
          )
            .slice(0, 7)
            .map((a, i) => {
              const disputed = a.lines.some((l) => l.consensus.disputed);
              const unconfirmed = a.lines.some((l) => l.consensus.unconfirmed);
              return (
                <DisclosureRow
                  as="div"
                  size="sm"
                  key={i}
                  title={
                    <>
                      {a.spec.label} <span className="font-mono text-primary">{rangeText(a)}</span>
                    </>
                  }
                  count={`${a.lines.length} variant${a.lines.length === 1 ? "" : "s"}`}
                  meta={
                    disputed || unconfirmed ? (
                      <>
                        {disputed && <StandingTag state="disputed" />}
                        {unconfirmed && <StandingTag state="unconfirmed" />}
                      </>
                    ) : undefined
                  }
                  open={openLines.has(String(i))}
                  onToggle={() => toggleLine(String(i))}
                >
                  <VariantLines attribute={a} />
                </DisclosureRow>
              );
            })}
        </div>
      </section>
    );
  return (
    <div className="space-y-6" data-testid="family-specs">
      <section aria-label="Figures by variant">
        <Eyebrow>By variant ({family.variants.map((v) => v.name).join(", ")})</Eyebrow>
        {familyGroups(family).map((g) => (
          <div key={g.id} className="mt-3">
            <Eyebrow>{g.label}</Eyebrow>
            <ul className="divide-y divide-border">
              {g.attributes.map((a) => (
                <li key={a.spec.key} className="py-2" data-testid={`family-spec-${a.spec.key}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm">{a.spec.label}</span>
                    <span className="font-mono text-primary">
                      {rangeText(a)}
                      {a.range && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          across {a.lines.length} variants
                        </span>
                      )}
                    </span>
                  </div>
                  <VariantLines attribute={a} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
      {drone.specs.length > 0 && (
        <section aria-label="Reported for the family as a whole">
          <Eyebrow>Reported for the family as a whole</Eyebrow>
          <p className="text-xs text-muted-foreground">
            Posts that name the family and not one variant. These are reports, not a figure for any
            one aircraft, so no consensus is shown.
          </p>
          <OwnSpecTable drone={drone} plain />
        </section>
      )}
    </div>
  );
}

/** Reserve a line for price and fill unranked slots in the full table's reading order. */
function keySpecs(specs: SpecAttribute[]) {
  const cost = specs.find((s) => s.key === "unit_cost");
  const ordered = new Set([...topSpecs(specs, 7), ...groupSpecs(specs).flatMap((g) => g.specs)]);
  if (cost) ordered.delete(cost);
  return cost ? [...Array.from(ordered).slice(0, 6), cost] : Array.from(ordered).slice(0, 7);
}

function OwnSpecTable({
  drone,
  plain = false,
  preview = false,
}: {
  drone: Drone;
  plain?: boolean;
  preview?: boolean;
}) {
  const [sel, setSel] = useState<ClaimSelection | null>(null);
  const options = useConsensusOptions(drone);
  // The sheet reads the selection from the live entry, so a verdict given in it shows at once
  // instead of on the copy that was clicked.
  const live = sel ? liveSelection(drone, sel) : null;
  const rows = useMemo(
    () => (preview ? keySpecs(drone.specs) : drone.specs),
    [drone.specs, preview],
  );
  // Each row reads its consensus in several columns; compute it once per attribute.
  const consensusBySpec = useMemo(
    () => new Map(rows.map((s) => [s, consensus(s, options)])),
    [rows, options],
  );
  // This index is just a React key for the displayed row, never a claim placement.
  const rowKeys = useMemo(
    () => new Map(drone.specs.map((s, i) => [s, `${specIdentity(s)}|${i}`])),
    [drone.specs],
  );
  const cons = (s: SpecAttribute) => consensusBySpec.get(s) ?? consensus(s, options);
  const chips = (s: SpecAttribute) => (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {s.claims.map((claim, i) => (
        <ClaimChip key={i} claim={claim} onOpen={() => setSel({ spec: s, claim })} />
      ))}
    </div>
  );
  // Fixed widths: a source URL is a long unbroken string, and under auto layout it took every
  // pixel and crammed the value columns together.
  const columns: Column<SpecAttribute>[] = plain
    ? [
        {
          id: "attribute",
          header: "Attribute",
          width: "85%",
          cell: (s) => (
            <>
              {s.label}
              {chips(s)}
            </>
          ),
        },
        {
          id: "reports",
          header: "Reports",
          width: "15%",
          className: "font-mono text-xs",
          cell: (s) => s.claims.length,
        },
      ]
    : [
        {
          id: "attribute",
          header: "Attribute",
          width: "44%",
          cell: (s) => (
            <>
              {s.label}{" "}
              {s.discoveredBy === "ai" && (
                <Tag tone="accent" className="ml-1">
                  AI-discovered
                </Tag>
              )}
              {chips(s)}
            </>
          ),
        },
        {
          id: "consensus",
          header: "Consensus",
          width: "19%",
          className: "font-mono text-primary",
          cell: (s) => {
            const c = cons(s);
            return (
              <>
                {c.display}{" "}
                {c.stepChange && (
                  <span className="block font-sans text-[11px] text-muted-foreground">
                    {asOf(c.stepChange)} · {previously(c.stepChange)}
                  </span>
                )}
                {c.disputed && <StandingTag state="disputed" className="ml-1" />}
                {c.unconfirmed && <StandingTag state="unconfirmed" className="ml-1" />}
                <OwnSideTag support={c.support} />
              </>
            );
          },
        },
        {
          id: "spread",
          header: "Spread",
          width: "12%",
          className: "font-mono text-xs text-muted-foreground",
          cell: (s) => {
            const c = cons(s);
            const ranges = statedRanges(c);
            return (
              <>
                {spread(c) || (ranges.length ? "" : "—")}
                {/* What each source stated as a range or bound; the card shows the same lines. */}
                {ranges.map((line) => (
                  <span key={line} className="block text-[11px] [overflow-wrap:anywhere]">
                    {line}
                  </span>
                ))}
              </>
            );
          },
        },
        {
          id: "sources",
          header: "Sources",
          width: "14%",
          className: "font-mono text-xs",
          cell: (s) => {
            const c = cons(s);
            return (
              <>
                {c.sources}
                {c.support && (
                  <span className="block text-[11px] text-muted-foreground">
                    {supportDetail(c.support)}
                  </span>
                )}
                {c.stepChange && (
                  <span className="block text-[11px] text-muted-foreground">
                    {stepSources(c.stepChange)}
                  </span>
                )}
              </>
            );
          },
        },
        {
          id: "confidence",
          header: "Conf.",
          width: "11%",
          cell: (s) => <ConfidenceTag level={cons(s).confidence} />,
        },
      ];
  return (
    <>
      {sel && !live && (
        <p role="alert" className="text-sm text-destructive">
          The selected claim changed or matches more than one row. Check the current specifications.
        </p>
      )}
      {preview ? (
        <KeyFigures
          specs={rows}
          value={cons}
          rowKey={(s) => rowKeys.get(s)!}
          details={(s) => (
            <>
              {statedRanges(cons(s)).map((line, i) => (
                <p key={i}>{line}</p>
              ))}
              {chips(s)}
            </>
          )}
        />
      ) : (
        <DataTable
          bare
          label="Specifications"
          columns={columns}
          rows={drone.specs}
          sections={groupSpecs(drone.specs).map((g) => ({
            id: g.id,
            label: g.label,
            rows: g.specs,
          }))}
          rowKey={(s) => rowKeys.get(s)!}
          tableFrom={plain ? "xl" : "5xl"}
          card={(s) => {
            if (plain)
              return (
                <div data-testid={`spec-${s.key}`}>
                  <p className="text-sm">{s.label}</p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {s.claims.length} report{s.claims.length === 1 ? "" : "s"}
                  </p>
                  {chips(s)}
                </div>
              );
            const c = cons(s);
            return (
              // The name and the claims on the left, the figure and what it rests on on the right;
              // on a phone the figure comes between the two.
              <div
                data-testid={`spec-${s.key}`}
                className="grid gap-x-5 @xl/table:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] @xl/table:grid-rows-[auto_1fr]"
              >
                <div className="flex items-start justify-between gap-2 @xl/table:justify-start">
                  <p className="text-sm">
                    {s.label}
                    {s.discoveredBy === "ai" && (
                      <Tag tone="accent" className="ml-1.5">
                        AI
                      </Tag>
                    )}
                  </p>
                  <ConfidenceTag level={c.confidence} />
                </div>
                <div className="min-w-0 @xl/table:col-start-2 @xl/table:row-span-2 @xl/table:row-start-1">
                  <p className="mt-1 font-mono text-lg text-primary @xl/table:mt-0">
                    {c.display}
                    {c.disputed && <StandingTag state="disputed" className="ml-2" />}
                    {c.unconfirmed && <StandingTag state="unconfirmed" className="ml-2" />}
                    <OwnSideTag support={c.support} />
                  </p>
                  {c.stepChange && (
                    <p className="font-mono text-xs text-muted-foreground">
                      {asOf(c.stepChange)} · {previously(c.stepChange)} ·{" "}
                      {stepSources(c.stepChange)}
                    </p>
                  )}
                  <p className="font-mono text-xs text-muted-foreground">
                    {spread(c) ? `${spread(c)} · ` : ""}
                    {c.sources} source{c.sources === 1 ? "" : "s"}
                    {c.unconfirmedClaims ? ` · ${c.unconfirmedClaims} unconfirmed left out` : ""}
                    {c.support ? ` · ${supportDetail(c.support)}` : ""}
                  </p>
                  {statedRanges(c).map((line) => (
                    <p key={line} className="font-mono text-[11px] text-muted-foreground">
                      {line}
                    </p>
                  ))}
                </div>
                {chips(s)}
              </div>
            );
          }}
        />
      )}
      <ProvenanceSheet
        selection={live}
        droneId={drone.id}
        droneName={drone.name}
        specs={drone.specs}
        onClose={() => setSel(null)}
      />
    </>
  );
}

import { Gauge } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import {
  MAX_CAPABILITIES,
  capabilities,
  figureStanding,
  type Capability,
  type FigureStanding,
} from "@/entities/drone/capabilities";
import { alsoText, spreadText } from "@/entities/drone/consensus";
import { evidenceOf } from "@/entities/drone/evidence";
import {
  familyFigures,
  familyHeadlines,
  type FamilyAttribute,
} from "@/entities/drone/family-figures";
import type { Drone } from "@/entities/drone/types";
import {
  reasonSentences,
  unconfirmedReason,
  type UnconfirmedReason,
} from "@/entities/drone/unconfirmed-reason";
import { cn } from "@/lib/utils";
import { DisclosureButton, DisclosureChevron } from "@/shared/ui/disclosure-row";
import { Eyebrow, Panel, StandingTag } from "@/shared/ui/primitives";
import { SectionLink } from "./dossier-navigation";
import { rangeText } from "./family-figures-text";
import { VariantLines } from "./family-figures-view";
import { useConsensusOptions } from "./figure-change";
import { FigureDetails, Standing } from "./figure-details";
import { useClaimSheet } from "./use-claim-sheet";
import { grouped, groupedSpread } from "@/shared/ui/format";
import { useSystemNames } from "@/shared/infra/use-services";

interface Tile {
  key: string;
  label: string;
  value: string;
  standing: ReactNode;
  basis: string;
  details: ReactNode;
}

/** Reasons said in full; the figures behind the rest open to theirs. */
const REASONS = 2;

/**
 * The answer first: four to six figures with their standing, sources and spread, and under them why
 * the unconfirmed ones are unconfirmed and what each waits for. A family shows its variants' figures.
 */
export function CapabilitiesPanel({ drone, catalog }: { drone: Drone; catalog: readonly Drone[] }) {
  const options = useConsensusOptions(drone);
  const { chips, sheet } = useClaimSheet(drone, options);
  const names = useSystemNames();
  const family = useMemo(
    () => familyFigures(drone, catalog, options, names.of),
    [drone, catalog, options, names.of],
  );
  const own = useMemo(() => (family ? [] : capabilities(drone, options)), [family, drone, options]);
  const shared = useMemo(() => (family ? familyHeadlines(family, MAX_CAPABILITIES) : []), [family]);
  const tiles: Tile[] = family
    ? shared.map((a, i) => familyTile(a, i))
    : own.map((c, i) => ({
        key: String(i),
        label: c.spec.label,
        value: grouped(c.figure.display),
        standing: <Standing of={c} />,
        basis: basisOf(c),
        details: <FigureDetails of={c} chips={chips(c.spec)} />,
      }));
  const why = reasonSentences(
    family
      ? shared.flatMap((a) =>
          a.lines.flatMap((l) => {
            const reason = l.consensus.unconfirmed ? unconfirmedReason(l.spec) : undefined;
            return reason ? [{ label: `${a.spec.label} (${names.of(l)})`, reason }] : [];
          }),
        )
      : own.flatMap((c): { label: string; reason: UnconfirmedReason }[] =>
          c.reason ? [{ label: c.spec.label, reason: c.reason }] : [],
        ),
  );
  const evidence = evidenceOf(drone);
  return (
    <Panel
      icon={Gauge}
      title="What it can do"
      right={
        <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
          {!family && evidence.figures > 0 && (
            <span>
              {evidence.confirmed} of {evidence.figures} measured figures confirmed
            </span>
          )}
          <SectionLink id="specs">All figures</SectionLink>
        </span>
      }
    >
      {tiles.length ? (
        <Tiles key={drone.id} tiles={tiles} />
      ) : (
        <p className="text-sm text-muted-foreground">
          No report the catalogue counts gives a figure for what this system can do.
        </p>
      )}
      {why.length > 0 && (
        <section className="mt-4 max-w-3xl">
          <Eyebrow as="h3">Why unconfirmed</Eyebrow>
          <ul className="mt-1 space-y-1 text-sm">
            {why.slice(0, REASONS).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {why.length > REASONS && (
            <p className="mt-1 text-xs text-muted-foreground">
              Open {family ? "the variant" : "a figure"} to see the reason for the others.
            </p>
          )}
        </section>
      )}
      {sheet}
    </Panel>
  );
}

const basisOf = ({ figure: c }: Capability) =>
  [
    c.sources ? `${c.sources} source${c.sources === 1 ? "" : "s"}` : "No report",
    alsoText(c) && grouped(alsoText(c)),
    spreadText(c) && `spread ${groupedSpread(spreadText(c))}`,
    // Said here only when it is so of every source; the table's tag has room for those not placed.
    !!c.support?.ownSide && c.support.ownSide === c.sources && "own side only",
  ]
    .filter(Boolean)
    .join(" · ");

function familyTile(a: FamilyAttribute, i: number): Tile {
  const standings = a.lines.map((l) => figureStanding(l.spec, l.consensus));
  const all = (s: FigureStanding) => standings.every((x) => x === s);
  return {
    key: String(i),
    label: a.spec.label,
    value: rangeText(a),
    standing: (
      <>
        {a.lines.some((l) => l.consensus.disputed) && <StandingTag state="disputed" />}
        {all("unconfirmed") ? (
          <StandingTag state="unconfirmed" />
        ) : (
          <span className="text-xs text-muted-foreground">
            {all("confirmed")
              ? "Confirmed"
              : `${standings.filter((x) => x === "confirmed").length} of ${standings.length} confirmed`}
          </span>
        )}
      </>
    ),
    basis: `${a.lines.length} variant${a.lines.length === 1 ? "" : "s"}`,
    details: <VariantLines attribute={a} />,
  };
}

/** The figures side by side. One opens at a time, under the grid, so the others keep their place. */
function Tiles({ tiles }: { tiles: readonly Tile[] }) {
  const id = useId();
  const [open, setOpen] = useState<string>();
  const shown = tiles.find((t) => t.key === open);
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {tiles.map((t) => (
          <DisclosureButton
            key={t.key}
            open={t.key === open}
            onToggle={() => setOpen((was) => (was === t.key ? undefined : t.key))}
            controls={t.key === open ? id : undefined}
            className={cn(
              "flex min-w-0 flex-col gap-1 rounded-md border p-3 text-left [overflow-wrap:anywhere]",
              t.key === open ? "border-primary bg-selected" : "border-border hover:bg-secondary/40",
            )}
          >
            <span className="flex w-full items-start justify-between gap-1 text-xs text-muted-foreground">
              {t.label}
              <DisclosureChevron open={t.key === open} />
            </span>
            <span className="font-mono text-lg leading-tight text-foreground">{t.value}</span>
            <span className="flex flex-wrap items-center gap-1">{t.standing}</span>
            <span className="text-xs text-muted-foreground">{t.basis}</span>
          </DisclosureButton>
        ))}
      </div>
      {shown && (
        <section
          id={id}
          aria-label={`${shown.label}: what it rests on`}
          className="mt-2 rounded-md border border-border bg-secondary/30 p-3"
        >
          <p className="mb-1 text-sm font-medium">{shown.label}</p>
          {shown.details}
        </section>
      )}
    </>
  );
}

import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  suggestedFor,
  suggestedPairs,
  type SuggestedPair,
} from "@/entities/drone/comparison-pairs";
import {
  comparisonSummary,
  compareSystems,
  type MeasureRow,
  type NoDifference,
  type SideFigure,
} from "@/entities/drone/spec-difference";
import { type Drone } from "@/entities/drone/types";
import {
  ewMatrix,
  kineticEnvelope,
  type KineticVerdict,
  type ThreatVerdict,
} from "@/entities/normalization/ew-matrix";
import { intersectBands, linkIsFiber } from "@/entities/normalization/rf";
import { cn } from "@/lib/utils";
import { useAttached, useDrones, useSystemNames } from "@/shared/infra/use-services";
import { DataTable } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { grouped } from "@/shared/ui/format";
import {
  Btn,
  EmptyNote,
  Eyebrow,
  Loading,
  PageTitle,
  Panel,
  StandingTag,
  Tag,
} from "@/shared/ui/primitives";
import { threatConclusion } from "./ew-conclusion";
import { SystemPanel } from "./system-panel";

function overlap(a: Drone, b: Drone) {
  const shared: string[] = [];
  for (const x of a.rf)
    for (const y of b.rf) {
      if (linkIsFiber(x) || linkIsFiber(y)) continue;
      const hit = x.freqMHz && y.freqMHz ? intersectBands(x.freqMHz, y.freqMHz) : undefined;
      if (hit) shared.push(`${x.role}/${y.role} · ${hit[0]}–${hit[1]} MHz`);
      else if (!x.freqMHz && !y.freqMHz && x.band === y.band)
        shared.push(`${x.role}/${y.role} · ${x.band}`);
    }
  return [...new Set(shared)];
}

const VERDICT: Record<ThreatVerdict, { label: string; cls: string }> = {
  jammed: { label: "Jammed", cls: "border-destructive/60 bg-destructive/10 text-destructive" },
  contested: { label: "Contested", cls: "border-warning/60 bg-warning/10 text-warning" },
  safe: { label: "Out of band", cls: "border-success/60 bg-success/10 text-success" },
  fiber_immune: { label: "Fiber immune", cls: "border-primary/60 bg-primary/10 text-primary" },
  unknown: { label: "Unknown", cls: "border-border text-muted-foreground" },
};

function EwColumn({ target, attacker }: { target: Drone; attacker: Drone }) {
  const names = useSystemNames();
  const m = ewMatrix(target, attacker);
  return (
    <div>
      <Eyebrow className="mb-2">
        {names.of(target)} vs {names.of(attacker)} EW
        {m.antiJam && <span className="ml-2 text-accent">· anti-jam fitted</span>}
      </Eyebrow>
      {!m.rows.length ? (
        <EmptyNote>No jammer recorded on {names.of(attacker)}.</EmptyNote>
      ) : (
        <ul className="space-y-2">
          {m.rows.map((r, i) => (
            <li key={i} className={`border-l-2 p-2.5 ${VERDICT[r.verdict].cls}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs uppercase">{r.role}</span>
                <span className="font-mono text-[11px] font-semibold uppercase">
                  {VERDICT[r.verdict].label}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-sm text-foreground">{r.link}</p>
              <p className="text-xs text-muted-foreground">{r.rationale}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const KINETIC: Record<KineticVerdict, { label: string; cls: string }> = {
  in_envelope: { label: "Engageable", cls: VERDICT.jammed.cls },
  outside: { label: "Outside envelope", cls: VERDICT.safe.cls },
  unknown: { label: "Unknown", cls: VERDICT.unknown.cls },
};

function KineticColumn({ target, defender }: { target: Drone; defender: Drone }) {
  const names = useSystemNames();
  const rows = kineticEnvelope(target, defender);
  if (!rows.length) return null;
  return (
    <div>
      <Eyebrow className="mb-2">
        {names.of(target)} vs {names.of(defender)} kinetic envelope
      </Eyebrow>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.check} className={`border-l-2 p-2.5 ${KINETIC[r.verdict].cls}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs uppercase">{r.check}</span>
              <span className="font-mono text-[11px] font-semibold uppercase">
                {KINETIC[r.verdict].label}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">{r.rationale}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Both directions in one sentence each, then the checks behind them. */
function ThreatPanel({ a, b }: { a: Drone; b: Drone }) {
  const names = useSystemNames();
  const conclusions = [threatConclusion(a, b, names.of), threatConclusion(b, a, names.of)].filter(
    (c) => !!c,
  );
  const fibre = [a, b].some((d) => d.rf.some((r) => linkIsFiber(r)));
  if (!conclusions.length && !fibre)
    return (
      <Panel title="EW threat matrix">
        <p className="text-sm text-muted-foreground">
          Neither system has a jammer or an engagement limit recorded, so there is nothing to check.
        </p>
      </Panel>
    );
  return (
    <Panel title="EW threat matrix">
      <div className="space-y-5">
        {conclusions.map((c) => (
          <p key={c.text} className="text-sm">
            <span className="font-medium">{c.text}</span>{" "}
            <span className="text-muted-foreground">{c.basis}</span>
          </p>
        ))}
        <div className="grid gap-6 md:grid-cols-2">
          <EwColumn target={a} attacker={b} />
          <EwColumn target={b} attacker={a} />
          <KineticColumn target={a} defender={b} />
          <KineticColumn target={b} defender={a} />
        </div>
      </div>
    </Panel>
  );
}

const hasFrequency = (d: Drone) => d.rf.some((r) => r.freqMHz && !linkIsFiber(r));

function OverlapPanel({ a, b }: { a: Drone; b: Drone }) {
  const shared = overlap(a, b);
  const fiberLinked = [a, b].filter((d) => d.rf.some((r) => linkIsFiber(r)));
  const names = useSystemNames();
  const missing = [a, b].filter((d) => !hasFrequency(d));
  return (
    <Panel title="Potential frequency overlap">
      {shared.length ? (
        <ul className="flex flex-wrap gap-2">
          {shared.map((s) => (
            <li key={s}>
              <Tag tone="danger">{s}</Tag>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {missing.length
            ? `No frequency recorded for ${missing.map(names.of).join(" or ")}, so an overlap cannot be told.`
            : "No overlapping frequencies in the recorded links."}
        </p>
      )}
      {fiberLinked.length > 0 && (
        <p className="mt-3 text-sm text-accent">
          {fiberLinked.map(names.of).join(", ")} {fiberLinked.length > 1 ? "use" : "uses"} a
          fiber-optic link, so that link has no radio frequency to compare.
        </p>
      )}
    </Panel>
  );
}

const WHY: Record<NoDifference, string> = {
  disputed: "Sources disagree",
  no_unit: "No report states the unit",
  unit: "Not in one unit",
  range: "Given as a range",
  scope: "Measured differently",
  not_a_number: "Not comparable numbers",
};

function Figure({ f }: { f: SideFigure }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <span>{grouped(f.display)}</span>
      {f.disputed && <StandingTag state="disputed" />}
      {f.unconfirmed && <StandingTag state="unconfirmed" />}
    </span>
  );
}

/** How much more the higher side has, and the two figures as bars on one scale. */
function Difference({ row, names }: { row: MeasureRow; names: { a: string; b: string } }) {
  if (!row.difference || !row.share)
    return (
      <span className="text-xs text-muted-foreground">
        No difference shown: {WHY[row.why ?? "not_a_number"].toLowerCase()}
      </span>
    );
  const { leads, more } = row.difference;
  return (
    <div className="space-y-1">
      <p className="text-xs">
        {!leads
          ? "About the same"
          : more >= 2
            ? `${names[leads]} ×${(more + 1).toFixed(more >= 9 ? 0 : 1)}`
            : `${names[leads]} +${Math.round(more * 100)} %`}
      </p>
      <div aria-hidden className="space-y-0.5">
        {(["a", "b"] as const).map((side) => (
          <div key={side} className="h-1.5 rounded-full bg-muted">
            <div
              className={cn("h-full rounded-full", side === "a" ? "bg-primary" : "bg-accent")}
              style={{ width: `${Math.max(2, row.share![side] * 100)}%` }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function SpecPanel({ a, b }: { a: Drone; b: Drone }) {
  const comparison = useMemo(() => compareSystems(a, b), [a, b]);
  const [open, setOpen] = useState(false);
  const { shared, oneSided } = comparison;
  const called = useSystemNames();
  const names = { a: called.text(a), b: called.text(b) };
  return (
    <Panel title="Specifications" contentClassName="space-y-4">
      {shared.length > 0 ? (
        <DataTable
          bare
          label="Shared measures"
          rows={shared}
          rowKey={(r) => r.semantic}
          card={(r) => (
            <div className="space-y-2">
              <p className="text-sm font-medium">{r.label}</p>
              <div className="grid grid-cols-2 gap-3 font-mono text-sm">
                {(["a", "b"] as const).map((side) => (
                  <div key={side} className="min-w-0">
                    <p className="text-xs text-muted-foreground">{names[side]}</p>
                    <Figure f={r[side]} />
                  </div>
                ))}
              </div>
              <Difference row={r} names={names} />
            </div>
          )}
          columns={[
            { id: "measure", header: "Measure", width: "22%", cell: (r) => r.label },
            ...(["a", "b"] as const).map((side) => ({
              id: side,
              header: names[side],
              width: "25%",
              className: "font-mono",
              cell: (r: MeasureRow) => <Figure f={r[side]} />,
            })),
            {
              id: "difference",
              header: "Difference",
              width: "28%",
              cell: (r) => <Difference row={r} names={names} />,
            },
          ]}
        />
      ) : (
        <EmptyNote>No measure is known for both systems.</EmptyNote>
      )}
      {oneSided.length > 0 && (
        <DisclosureRow
          as="div"
          title="Known for only one of them"
          count={oneSided.length}
          open={open}
          onToggle={() => setOpen((v) => !v)}
        >
          <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
            {(["a", "b"] as const).map((side) => (
              <div key={side} className="min-w-0">
                <Eyebrow className="mb-2">Only {names[side]}</Eyebrow>
                <ul className="space-y-1.5 text-sm">
                  {oneSided
                    .filter((o) => o.side === side)
                    .map((o) => (
                      <li key={o.semantic} className="flex flex-wrap justify-between gap-x-4">
                        <span className="text-muted-foreground">{o.label}</span>
                        <span className="font-mono">
                          <Figure f={o.figure} />
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        </DisclosureRow>
      )}
    </Panel>
  );
}

const PAIR_WHY = {
  counters: (n: number) => `${n} ${n === 1 ? "check says" : "checks say"} it can be countered`,
  same_kind: (n: number) => `same kind, ${n} measures confirmed on both`,
} as const;

function Suggestions({
  pairs,
  onPick,
}: {
  pairs: readonly SuggestedPair[];
  onPick: (a: string, b: string) => void;
}) {
  const names = useSystemNames();
  if (!pairs.length) return null;
  return (
    <section aria-label="Suggested pairs" className="space-y-2">
      <Eyebrow>Suggested pairs</Eyebrow>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {pairs.map((p) => (
          <li key={`${p.a.id} ${p.b.id}`}>
            <Btn
              variant="ghost"
              onClick={() => onPick(p.a.id, p.b.id)}
              className="h-full w-full flex-col items-start gap-0.5 py-2 text-left whitespace-normal"
            >
              <span className="block text-sm font-medium">
                {names.text(p.a)} and {names.text(p.b)}
              </span>
              <span className="block text-xs text-muted-foreground">
                {PAIR_WHY[p.why](p.basis)}
              </span>
            </Btn>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function CounterpartsPage({ a, b }: { a?: string | undefined; b?: string | undefined }) {
  const drones = useDrones();
  const attached = useAttached();
  const names = useSystemNames();
  const nav = useNavigate();
  const [more, setMore] = useState(false);
  const byId = (id: string | undefined) =>
    id ? drones.find((d) => d.id === id || d.viewOf?.includes(id)) : undefined;
  const chosen = byId(a);
  // Reading every system to find good pairs takes a moment, so only when they are shown.
  const wanted = attached && (more || !chosen);
  const pairs = useMemo(() => (wanted ? suggestedPairs(drones) : []), [wanted, drones]);
  const first = chosen ?? pairs[0]?.a ?? drones[0];
  const given = byId(b);
  // Never the same system twice.
  const wantedB = given && given.id !== first?.id ? given : undefined;
  const second = useMemo(() => {
    if (!attached || !first) return undefined;
    return wantedB ?? (chosen ? undefined : pairs[0]?.b) ?? suggestedFor(first, drones);
  }, [attached, first, wantedB, chosen, pairs, drones]);
  // The "not enough" verdict would otherwise flash while the store is still attaching.
  if (!attached) return <Loading label="Loading comparison…" />;
  if (!first || !second)
    return (
      <div className="space-y-6">
        <PageTitle>Counterpart comparison</PageTitle>
        <p className="text-sm text-muted-foreground">
          Needs at least two catalogued systems to compare. Add or promote a system first.
        </p>
      </div>
    );
  const show = (x: string, y: string) => nav({ to: "/counterparts", search: { a: x, b: y } });
  const summary = comparisonSummary(compareSystems(first, second), {
    a: names.text(first),
    b: names.text(second),
  });

  return (
    <div className="space-y-6">
      <PageTitle subtitle="Two systems measure by measure, and whether one can counter the other.">
        Counterpart comparison
      </PageTitle>
      {wanted ? (
        <Suggestions pairs={pairs} onPick={show} />
      ) : (
        <Btn variant="link" size="sm" onClick={() => setMore(true)}>
          Suggest pairs to compare
        </Btn>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <SystemPanel
          d={first}
          label="Change the first system"
          options={drones.filter((x) => x.id !== second.id)}
          onPick={(id) => show(id, second.id)}
        />
        <SystemPanel
          d={second}
          label="Change the second system"
          options={drones.filter((x) => x.id !== first.id)}
          onPick={(id) => show(first.id, id)}
        />
      </div>
      <p className="text-base">
        <span className="font-medium">{summary.conclusion}</span>{" "}
        <span className="text-sm text-muted-foreground">{summary.basis}</span>
      </p>
      <SpecPanel a={first} b={second} />
      <ThreatPanel a={first} b={second} />
      <OverlapPanel a={first} b={second} />
    </div>
  );
}

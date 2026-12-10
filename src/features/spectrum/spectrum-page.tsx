import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  fiberEntries,
  linkExposure,
  radarSystems,
  segmentStatus,
  spectrumEntries,
  unplottableEntries,
  type BandCoverage,
  type Exposure,
  type SegmentStatus,
  type SpectrumEntry,
} from "@/entities/normalization/spectrum-bands";
import { useDrones, useServices, useAttached } from "@/shared/infra/use-services";
import { Select } from "@/shared/ui/fields";
import { Btn, Loading, PageTitle, Panel, Card, Eyebrow } from "@/shared/ui/primitives";
import { useRelatedIntel, RelatedRail } from "@/shared/ui/intel-graph";
import { SpectrumChart } from "./spectrum-chart";

const EXPOSURE: Record<Exposure, { label: string; cls: string }> = {
  jammed: { label: "Jammed", cls: "border-destructive/60 bg-destructive/10 text-destructive" },
  evades: { label: "Evades", cls: "border-success/60 bg-success/10 text-success" },
  fiber: { label: "Fiber immune", cls: "border-primary/60 bg-primary/10 text-primary" },
  unknown: { label: "Unknown", cls: "border-border text-muted-foreground" },
};

interface ChipItem {
  id: string;
  name: string;
  /** A link of this system in this band has no recorded jammer cover. */
  gap?: boolean;
}

function Chips({
  items,
  cls,
  focus,
}: {
  items: ChipItem[];
  cls: string;
  focus: string | undefined;
}) {
  // One chip per system; a gap on any of its links marks the chip.
  const merged = new Map<string, ChipItem>();
  for (const item of items) {
    const prev = merged.get(item.id);
    if (!prev) merged.set(item.id, { ...item });
    else if (item.gap) prev.gap = true;
  }
  if (!merged.size) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {[...merged.values()].map((item) => (
        <span
          key={item.id}
          title={item.gap ? "A link here has no recorded jammer covering its range" : undefined}
          className={`border px-1.5 py-0.5 font-mono text-[11px] ${cls} ${
            focus && focus !== item.id ? "opacity-40" : ""
          }`}
        >
          {item.name}
          {item.gap && (
            <span className="ml-1 text-warning" aria-label="evasion gap">
              !
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

/** Union cover of a segment, with the busiest-point stacking count beside the percentage. */
function Coverage({ label, cover, tone }: { label: string; cover: BandCoverage; tone: string }) {
  if (cover.coveredMHz <= 0) return null;
  const pct = Math.round(cover.fraction * 100);
  const stacked = cover.peak > 1;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        <span>{label}</span>
        <span className="tabular-nums">
          {pct}%{stacked ? ` · ×${cover.peak}` : ""}
        </span>
      </div>
      <div
        className="mt-0.5 h-1 bg-secondary"
        role="img"
        aria-label={`${label}: ${pct}% covered${stacked ? `, ${cover.peak} spans at the busiest point` : ""}`}
      >
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function SegmentCard({ s, focus }: { s: SegmentStatus; focus: string | undefined }) {
  const hasCover = s.jammerCoverage.coveredMHz > 0 || s.radarCoverage.coveredMHz > 0;
  return (
    <Card className="p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-sm font-semibold text-foreground">{s.segment.label}</span>
        {s.evasionGap && (
          <span className="border border-warning/60 bg-warning/10 px-1.5 font-mono text-[10px] uppercase text-warning">
            Evasion gap
          </span>
        )}
      </div>
      <p className="mb-2 text-xs text-muted-foreground">{s.segment.use}</p>
      <dl className="space-y-1.5 text-xs">
        <Row label="Drone links">
          <Chips
            items={s.links.map((l) => ({
              id: l.systemId,
              name: l.system,
              gap: s.linkGaps.includes(l),
            }))}
            cls="border-accent/50 text-accent"
            focus={focus}
          />
        </Row>
        <Row label="Jammers">
          <Chips
            items={s.jammers.map((j) => ({ id: j.systemId, name: j.system }))}
            cls="border-destructive/50 text-destructive"
            focus={focus}
          />
        </Row>
        <Row label="Radars">
          <Chips
            items={s.radars.map((r) => ({ id: r.systemId, name: r.system }))}
            cls="border-primary/50 text-primary"
            focus={focus}
          />
        </Row>
        {s.detectors.length > 0 && (
          <Row label="RF detectors">
            <Chips
              items={s.detectors.map((d) => ({ id: d.systemId, name: d.system }))}
              cls="border-border text-foreground"
              focus={focus}
            />
          </Row>
        )}
        {s.protection.length > 0 && (
          <Row label="Anti-jam">
            <Chips
              items={s.protection.map((p) => ({ id: p.systemId, name: p.system }))}
              cls="border-success/50 text-success"
              focus={focus}
            />
          </Row>
        )}
      </dl>
      {hasCover && (
        <div className="mt-2 space-y-1.5 border-t border-border pt-2">
          <Coverage label="Jammer cover" cover={s.jammerCoverage} tone="bg-destructive" />
          <Coverage label="Radar watch" cover={s.radarCoverage} tone="bg-primary" />
        </div>
      )}
      {s.linkGaps.length > 0 && (
        <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-warning">
          {s.linkGaps.length} link{s.linkGaps.length === 1 ? "" : "s"} without jammer cover
        </p>
      )}
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

interface SpectrumPageProps {
  /** System id from the URL. When `onFocusChange` is given the page is controlled by it. */
  focus?: string | undefined;
  onFocusChange?: (id?: string) => void;
}

export function SpectrumPage({ focus: focusProp, onFocusChange }: SpectrumPageProps = {}) {
  const drones = useDrones();
  const svc = useServices();
  const attached = useAttached();
  const entries = useMemo(() => spectrumEntries(drones), [drones]);
  const segments = useMemo(() => segmentStatus(entries), [entries]);
  const radars = radarSystems(entries);
  const systems = useMemo(
    () => [...new Map(entries.map((e) => [e.systemId, e.system])).entries()],
    [entries],
  );
  // The URL owns the focus when the route passes it; standalone it falls back to local state.
  const [localFocus, setLocalFocus] = useState<string>();
  const focus = onFocusChange ? focusProp : localFocus;
  const setFocus = (id?: string) => {
    setLocalFocus(id);
    onFocusChange?.(id);
  };
  const focused = drones.find((d) => d.id === focus);
  const exposure = focused ? linkExposure(focused, entries) : [];
  const relatedIntel = useRelatedIntel(focus);
  const [copied, setCopied] = useState(false);
  // GNSS is the band every airframe depends on, so its links and protection get their own view.
  const gnss = segments.find((s) => s.segment.id === "gnss");
  const gnssLinks = useMemo(() => entries.filter((e) => e.role === "gnss"), [entries]);
  const unplottable = useMemo(() => {
    const bySystem = new Map<string, { name: string; count: number }>();
    for (const e of unplottableEntries(entries)) {
      const prev = bySystem.get(e.systemId);
      if (prev) prev.count += 1;
      else bySystem.set(e.systemId, { name: e.system, count: 1 });
    }
    return [...bySystem.entries()];
  }, [entries]);
  const fiber = useMemo(
    () => [...new Map(fiberEntries(entries).map((e) => [e.systemId, e.system])).entries()],
    [entries],
  );

  const copyLink = async () => {
    try {
      const url = new URL(window.location.href);
      if (focus) url.searchParams.set("focus", focus);
      else url.searchParams.delete("focus");
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard may be unavailable */
    }
  };

  // Until the store attaches, every segment reads as "no documented RF" — hold instead.
  if (!attached) return <Loading label="Loading spectrum…" />;

  return (
    <div className="space-y-6">
      <header>
        <PageTitle subtitle="Where drones transmit, where jammers blanket, and where C-UAS radars watch. Radars detect airframes even when a drone is radio-silent or fiber-tethered.">
          Spectrum: cat and mouse
        </PageTitle>
      </header>

      <Panel
        title="Inspect a system"
        right={
          <Btn variant="ghost" size="sm" onClick={copyLink}>
            {copied ? "Copied" : "Copy link"}
          </Btn>
        }
      >
        <Select
          value={focus ?? ""}
          onChange={(e) => setFocus(e.target.value || undefined)}
          aria-label="Inspect system"
          className="w-full sm:w-80"
        >
          <option value="">-- All systems --</option>
          {systems.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        {focused && (
          <div className="mt-4 space-y-2">
            {!exposure.length && (
              <p className="text-sm text-muted-foreground">No radio links recorded.</p>
            )}
            {exposure.map((x, i) => (
              <div key={i} className={`border-l-2 p-2.5 ${EXPOSURE[x.exposure].cls}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs uppercase">{x.link.role}</span>
                  <span className="font-mono text-[11px] font-semibold uppercase">
                    {EXPOSURE[x.exposure].label}
                  </span>
                </div>
                <p className="font-mono text-sm text-foreground">
                  {x.link.freqMHz ? `${x.link.freqMHz[0]}–${x.link.freqMHz[1]} MHz` : x.link.label}
                </p>
                <p className="text-xs text-muted-foreground">
                  {x.exposure === "jammed"
                    ? `Covered by ${x.by.join(", ")}`
                    : x.exposure === "evades"
                      ? "No recorded jammer covers this band"
                      : x.exposure === "fiber"
                        ? "Physical tether bypasses all RF jamming"
                        : "Frequency not recorded"}
                </p>
              </div>
            ))}
            {radars.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Airframe still detectable by radar: {radars.join(", ")}.{" "}
                <Link
                  to="/systems/$id"
                  params={{ id: focused.id }}
                  className="text-primary underline"
                >
                  Open dossier
                </Link>
              </p>
            )}
            {focused && (
              <div className="mt-4 pt-4 border-t border-border">
                <RelatedRail
                  edges={relatedIntel?.edges ?? []}
                  title={`Related to ${focused.name}`}
                  maxItems={8}
                />
              </div>
            )}
          </div>
        )}
      </Panel>

      {(gnssLinks.length > 0 || (gnss?.protection.length ?? 0) > 0) && (
        <Panel title="GNSS: reliance and protection">
          <div className="space-y-3 text-xs">
            <div>
              <Eyebrow>Relies on GNSS</Eyebrow>
              <div className="mt-1">
                <Chips
                  items={gnssLinks.map((l) => ({ id: l.systemId, name: l.system }))}
                  cls="border-accent/50 text-accent"
                  focus={focus}
                />
              </div>
            </div>
            <div>
              <Eyebrow>Anti-jam protection</Eyebrow>
              <div className="mt-1">
                <Chips
                  items={(gnss?.protection ?? []).map((p) => ({
                    id: p.systemId,
                    name: p.system,
                  }))}
                  cls="border-success/50 text-success"
                  focus={focus}
                />
              </div>
            </div>
            <p className="text-muted-foreground">
              GNSS is the band every airframe depends on and the first one jammers target.
              Protection makes a receiver more resistant, not invisible.
            </p>
          </div>
        </Panel>
      )}

      <Panel title="Band occupancy">
        <SpectrumChart entries={entries} focus={focus} onSelect={setFocus} />
        <p className="mt-2 text-xs text-muted-foreground">
          Spans are recorded frequency ranges on a log axis. Select a span to inspect its system.
        </p>
        {unplottable.length > 0 && (
          <div className="mt-3 border-t border-border pt-2">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Not on the chart · {unplottable.length} system
              {unplottable.length === 1 ? "" : "s"} without a recorded frequency
            </p>
            <div className="mt-1 flex flex-wrap gap-1">
              {unplottable.map(([id, { name, count }]) => (
                <Link
                  key={id}
                  to="/systems/$id"
                  params={{ id }}
                  hash="#rf"
                  className="border border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-primary"
                  title="Open the RF panel to fill in the frequency"
                >
                  {name}
                  {count > 1 ? ` ×${count}` : ""}
                </Link>
              ))}
            </div>
          </div>
        )}
      </Panel>

      <section>
        <h2 className="mb-3 font-mono text-xs uppercase tracking-widest text-muted-foreground">
          Band cards · low → high
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {segments.map((s) => (
            <SegmentCard key={s.segment.id} s={s} focus={focus} />
          ))}
        </div>
      </section>

      {fiber.length > 0 && (
        <Panel title="RF-immune · fiber tethers">
          <Chips
            items={fiber.map(([id, name]) => ({ id, name }))}
            cls="border-primary/50 text-primary"
            focus={focus}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            Tethered airframes fly on fiber: radio jamming does not apply to their control link.
          </p>
        </Panel>
      )}
    </div>
  );
}

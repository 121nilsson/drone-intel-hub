import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  fiberEntries,
  gnssKnown,
  linkExposure,
  radarSystems,
  segmentStatus,
  spectrumCover,
  spectrumEntries,
  type BandCoverage,
  type Exposure,
  type SegmentStatus,
  type SpectrumEntry,
  type SpectrumKind,
} from "@/entities/normalization/spectrum-bands";
import { useDrones, useAttached, useSystemNames } from "@/shared/infra/use-services";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Select } from "@/shared/ui/fields";
import {
  Btn,
  Card,
  Eyebrow,
  Loading,
  PageFigures,
  PageTitle,
  Panel,
  Tag,
} from "@/shared/ui/primitives";
import { chipLinkClass } from "@/shared/ui/links";
import { useRelatedIntel, RelatedRail } from "@/shared/ui/intel-graph";
import { SpectrumChart } from "./spectrum-chart";
import { bandGroups } from "./spectrum-overlap";
import { unplottedLabel, unplottedSystems } from "./unplotted";

/** What a band that is not a link of the system's own is, in a sentence. */
const BAND_USE: Record<Exclude<SpectrumKind, "link">, string> = {
  jammer: "Jams this band",
  radar: "Radar on this band",
  detector: "Listens on this band",
  antijam: "Antenna against jamming",
  unstated: "The reports do not say what the band is used for",
};

const num = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, noun: string) => `${num(n)} ${noun}${n === 1 ? "" : "s"}`;
const systemsIn = (list: SpectrumEntry[]) => new Set(list.map((e) => e.systemId)).size;
const bandText = (e: SpectrumEntry) => {
  if (!e.freqMHz) return e.label;
  const [lo, hi] = e.freqMHz;
  return lo === hi ? `${lo} MHz` : `${lo}–${hi} MHz`;
};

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
  tone,
  focus,
}: {
  items: ChipItem[];
  tone: "default" | "primary" | "accent" | "danger" | "success";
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
        <Tag
          key={item.id}
          tone={tone}
          title={item.gap ? "A link here has no recorded jammer covering its range" : undefined}
          className={focus && focus !== item.id ? "opacity-40" : undefined}
        >
          {item.name}
          {item.gap && (
            <span className="ml-1 text-warning" aria-label="evasion gap">
              !
            </span>
          )}
        </Tag>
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

/** What the card can say about links no jammer reaches, and how many jammers that rests on. */
function gapLine(s: SegmentStatus): string | undefined {
  if (!s.linkGaps.length) return undefined;
  if (!s.jammers.length) return "No jammer on record in this band, so no gap can be read";
  const jammers = plural(systemsIn(s.jammers), "jammer");
  return `${plural(s.linkGaps.length, "link")} without jammer cover, based on ${jammers}`;
}

function SegmentCard({ s, focus }: { s: SegmentStatus; focus: string | undefined }) {
  const gap = gapLine(s);
  const hasCover = s.jammerCoverage.coveredMHz > 0 || s.radarCoverage.coveredMHz > 0;
  return (
    <Card className="p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-sm font-semibold text-foreground">{s.segment.label}</span>
        {s.evasionGap && <Tag tone="warning">Evasion gap</Tag>}
      </div>
      <p className="mb-2 text-xs text-muted-foreground">{s.segment.use}</p>
      <dl className="space-y-1.5 text-xs">
        <Row label="Drone links">
          <Chips
            items={s.links.map((l) => ({
              id: l.systemId,
              name: l.system,
              gap: s.evasionGap && s.linkGaps.includes(l),
            }))}
            tone="accent"
            focus={focus}
          />
        </Row>
        <Row label="Jammers">
          <Chips
            items={s.jammers.map((j) => ({ id: j.systemId, name: j.system }))}
            tone="danger"
            focus={focus}
          />
        </Row>
        <Row label="Radars">
          <Chips
            items={s.radars.map((r) => ({ id: r.systemId, name: r.system }))}
            tone="primary"
            focus={focus}
          />
        </Row>
        {s.detectors.length > 0 && (
          <Row label="RF detectors">
            <Chips
              items={s.detectors.map((d) => ({ id: d.systemId, name: d.system }))}
              tone="default"
              focus={focus}
            />
          </Row>
        )}
        {s.unstated.length > 0 && (
          <Row label="Use not stated">
            <Chips
              items={s.unstated.map((u) => ({ id: u.systemId, name: u.system }))}
              tone="default"
              focus={focus}
            />
          </Row>
        )}
        {s.protection.length > 0 && (
          <Row label="Anti-jam">
            <Chips
              items={s.protection.map((p) => ({ id: p.systemId, name: p.system }))}
              tone="success"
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
      {gap && (
        <p className={`mt-2 text-xs ${s.evasionGap ? "text-warning" : "text-muted-foreground"}`}>
          {gap}
        </p>
      )}
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Eyebrow as="dt">{label}</Eyebrow>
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
  const attached = useAttached();
  const names = useSystemNames();
  const entries = useMemo(() => spectrumEntries(drones, names.of), [drones, names]);
  const segments = useMemo(() => segmentStatus(entries), [entries]);
  const radars = radarSystems(entries);
  const cover = useMemo(() => spectrumCover(entries), [entries]);
  const jammersPlaced = systemsIn(entries.filter((e) => e.kind === "jammer" && e.freqMHz));
  // The URL owns the focus when the route passes it; standalone it falls back to local state.
  const [localFocus, setLocalFocus] = useState<string>();
  const focus = onFocusChange ? focusProp : localFocus;
  const setFocus = (id?: string) => {
    setLocalFocus(id);
    onFocusChange?.(id);
  };
  const focused = drones.find((d) => d.id === focus);
  // Only systems the chart can place, and the one a link to this page names, whatever it has.
  const systems = useMemo(
    () =>
      drones
        .filter((d) => d.id === focus || cover.withFrequency.includes(d.id))
        .sort((a, b) => names.of(a).localeCompare(names.of(b))),
    [drones, cover, focus, names],
  );
  const otherBands = entries.filter((e) => e.systemId === focus && e.kind !== "link");
  const exposure = focused ? linkExposure(focused, entries) : [];
  const relatedIntel = useRelatedIntel(focus);
  const [copied, setCopied] = useState(false);
  const [unplottedOpen, setUnplottedOpen] = useState(false);
  // GNSS is the band every airframe depends on, so its links and protection get their own view.
  const gnss = segments.find((s) => s.segment.id === "gnss");
  const gnssInfo = useMemo(() => gnssKnown(entries), [entries]);
  const unplotted = useMemo(
    () => unplottedSystems(entries).filter((u) => cover.without.includes(u.systemId)),
    [entries, cover],
  );
  const named = useMemo(() => {
    const drawn = new Set(bandGroups(entries).flatMap((g) => g.systems.map((s) => s.id)));
    return cover.without.filter((id) => drawn.has(id)).length;
  }, [entries, cover]);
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
      <PageTitle
        subtitle="Where drones transmit, where jammers blanket, and where C-UAS radars watch. Radars detect airframes even when a drone is radio-silent or fiber-tethered."
        aside={
          <PageFigures
            items={[
              {
                label: "Systems with a frequency",
                value: `${num(cover.withFrequency.length)} of ${num(drones.length)}`,
              },
            ]}
          />
        }
      >
        Spectrum: cat and mouse
      </PageTitle>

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
          {systems.map((d) => (
            <option key={d.id} value={d.id}>
              {names.text(d)}
            </option>
          ))}
        </Select>
        {focused && (
          <div className="mt-4 space-y-2">
            {!exposure.length && !otherBands.length && (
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
                <p className="font-mono text-sm text-foreground">{bandText(x.link)}</p>
                <p className="text-xs text-muted-foreground">
                  {x.exposure === "jammed"
                    ? `Covered by ${x.by.join(", ")}`
                    : x.exposure === "evades"
                      ? `None of the ${plural(jammersPlaced, "jammer")} with a recorded frequency covers this band`
                      : x.exposure === "fiber"
                        ? "Physical tether bypasses all RF jamming"
                        : "Frequency not recorded"}
                </p>
              </div>
            ))}
            {otherBands.map((e, i) => (
              <div key={i} className="border-l-2 border-border p-2.5">
                <p className="font-mono text-sm text-foreground">{bandText(e)}</p>
                <p className="text-xs text-muted-foreground">
                  {BAND_USE[e.kind as keyof typeof BAND_USE]}
                </p>
              </div>
            ))}
            {exposure.length > 0 && radars.length > 0 && (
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
                  title={`Related to ${names.of(focused)}`}
                  maxItems={8}
                />
              </div>
            )}
          </div>
        )}
      </Panel>

      {gnssInfo.systems > 0 && (
        <Panel title="GNSS: reliance and protection">
          <div className="space-y-3 text-xs">
            <p className="text-sm text-foreground">
              {num(gnssInfo.systems)} of {num(drones.length)} systems have anything recorded about
              GNSS. The rest are unknown, not independent of it.
            </p>
            <div>
              <Eyebrow>Relies on GNSS</Eyebrow>
              <div className="mt-1">
                <Chips
                  items={gnssInfo.relies.map((l) => ({ id: l.systemId, name: l.system }))}
                  tone="accent"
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
                  tone="success"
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
        <p className="mb-3 text-sm text-foreground">
          The chart rests on {num(cover.withFrequency.length)} of {num(drones.length)} systems with
          a frequency{named > 0 && <> and {num(named)} more with only a named band</>}: an empty
          band means nothing on record, not an unused band.
        </p>
        <SpectrumChart
          entries={entries}
          focus={focus}
          onSelect={(id) => setFocus(id === focus ? undefined : id)}
        />
        <p className="mt-2 text-xs text-muted-foreground">
          Solid spans are recorded frequencies on a log axis. A dashed box is a radar band that
          reports name without a frequency, with the number of systems. Select a span to see which
          systems share its frequencies.
        </p>
        {unplotted.length > 0 && (
          <DisclosureRow
            as="div"
            size="sm"
            className="mt-3"
            title="Systems with a band on record but no frequency"
            count={num(unplotted.length)}
            open={unplottedOpen}
            onToggle={() => setUnplottedOpen((o) => !o)}
          >
            <div className="flex flex-wrap gap-1">
              {unplotted.map((u) => (
                <Link
                  key={u.systemId}
                  to="/systems/$id"
                  params={{ id: u.systemId }}
                  hash="#rf"
                  className={chipLinkClass}
                  title="Open the RF panel to fill in the frequency"
                >
                  {unplottedLabel(u)}
                </Link>
              ))}
            </div>
          </DisclosureRow>
        )}
      </Panel>

      <section>
        <Eyebrow as="h2" className="mb-3">
          Band cards · low → high
        </Eyebrow>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {segments.map((s) => (
            <SegmentCard key={s.segment.id} s={s} focus={focus} />
          ))}
        </div>
      </section>

      {fiber.length > 0 && (
        <Panel title="RF-immune · fiber tethers">
          <Chips items={fiber.map(([id, name]) => ({ id, name }))} tone="primary" focus={focus} />
          <p className="mt-2 text-xs text-muted-foreground">
            Tethered airframes fly on fiber: radio jamming does not apply to their control link.
          </p>
        </Panel>
      )}
    </div>
  );
}

import { useState } from "react";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel, EmptyNote } from "@/shared/ui/primitives";
import { capabilityOf } from "@/entities/drone/capabilities";
import { groupSensors } from "@/entities/drone/sensor-kind";
import { type Drone, type SpecAttribute } from "@/entities/drone/types";
import { Standing } from "./figure-details";
import { grouped } from "@/shared/ui/format";

export function SensorsPanel({
  drone: d,
  sensorFacts,
}: {
  drone: Drone;
  sensorFacts: SpecAttribute[];
}) {
  // One row per kind of sensor: reports write the same one many ways, in several languages. The
  // observations stay as written, folded under the row with their quotes.
  const groups = groupSensors(d.sensors ?? []);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (kind: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(kind)) next.add(kind);
      return next;
    });
  return (
    <Panel id="sensors" title="Sensors & cameras">
      <ul className="space-y-2 text-sm">
        {groups.map((g) => (
          <DisclosureRow
            key={g.kind}
            size="sm"
            title={g.label}
            count={`${g.reports} report${g.reports === 1 ? "" : "s"}`}
            open={open.has(g.kind)}
            onToggle={() => toggle(g.kind)}
          >
            <ul className="space-y-2">
              {g.observations.map((s, i) => (
                <li key={`${s.name}-${i}`}>
                  <p>{s.name}</p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {[s.model, s.manufacturer].filter(Boolean).join(" · ")}
                  </p>
                  {s.evidence && (
                    <p className="text-xs leading-relaxed text-muted-foreground">“{s.evidence}”</p>
                  )}
                </li>
              ))}
            </ul>
          </DisclosureRow>
        ))}
        {!d.sensors?.length && !sensorFacts.length && (
          <li>
            <EmptyNote>None reported.</EmptyNote>
          </li>
        )}
      </ul>
      {sensorFacts.length > 0 && (
        <>
          <p className="mt-3 text-xs font-medium text-muted-foreground">Figures</p>
          <ul className="mt-1 space-y-2 text-sm">
            {sensorFacts.map((s) => {
              const of = capabilityOf(s);
              const c = of.figure;
              return (
                <li key={s.key}>
                  <p>{s.label}</p>
                  <p className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
                    {grouped(c.display)} · {c.sources} source{c.sources === 1 ? "" : "s"}
                    <Standing of={of} />
                  </p>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Panel>
  );
}

import { Panel, EmptyNote } from "@/shared/ui/primitives";
import { consensus } from "@/entities/drone/consensus";
import { groupSensors } from "@/entities/drone/sensor-kind";
import { type Drone, type SpecAttribute } from "@/entities/drone/types";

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
  return (
    <Panel id="sensors" title="Sensors & cameras" className="scroll-mt-28">
      <ul className="space-y-2 text-sm">
        {groups.map((g) => (
          <li key={g.kind}>
            <details>
              <summary className="cursor-pointer">
                {g.label}
                <span className="ml-2 font-mono text-xs text-muted-foreground">
                  {g.reports} report{g.reports === 1 ? "" : "s"}
                </span>
              </summary>
              <ul className="mt-1 space-y-2 border-l pl-3">
                {g.observations.map((s, i) => (
                  <li key={`${s.name}-${i}`}>
                    <p>{s.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {[s.model, s.manufacturer].filter(Boolean).join(" · ")}
                    </p>
                    {s.evidence && (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        “{s.evidence}”
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
        {!d.sensors?.length && !sensorFacts.length && (
          <li>
            <EmptyNote>No sensors traced.</EmptyNote>
          </li>
        )}
      </ul>
      {sensorFacts.length > 0 && (
        <>
          <p className="mt-3 text-xs font-medium text-muted-foreground">Figures</p>
          <ul className="mt-1 space-y-2 text-sm">
            {sensorFacts.map((s) => {
              const c = consensus(s);
              return (
                <li key={s.key}>
                  <p>{s.label}</p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {c.display} · {c.sources} source{c.sources === 1 ? "" : "s"}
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

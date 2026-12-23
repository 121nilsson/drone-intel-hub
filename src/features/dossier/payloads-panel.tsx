import { useState } from "react";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel, EmptyNote } from "@/shared/ui/primitives";
import { capabilityOf } from "@/entities/drone/capabilities";
import { groupPayloads } from "@/entities/drone/payload-kind";
import { type Drone, type SpecAttribute } from "@/entities/drone/types";
import { Standing } from "./figure-details";
import { grouped } from "@/shared/ui/format";

export function PayloadsPanel({
  drone: d,
  payloadFacts,
}: {
  drone: Drone;
  payloadFacts: SpecAttribute[];
}) {
  // One row per kind of payload; the observations stay as written, folded under the row.
  const groups = groupPayloads(d.payloads ?? []);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (kind: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(kind)) next.add(kind);
      return next;
    });
  return (
    <Panel id="payloads" title="Payload configurations">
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
              {g.observations.map((p, i) => (
                <li key={`${p.name}-${i}`}>
                  <p>
                    {p.name}
                    {p.quantity ? ` × ${p.quantity}` : ""}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {[p.category, p.weightKg ? `${p.weightKg} kg` : undefined]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {p.evidence && (
                    <p className="text-xs leading-relaxed text-muted-foreground">“{p.evidence}”</p>
                  )}
                </li>
              ))}
            </ul>
          </DisclosureRow>
        ))}
        {!d.payloads?.length && !payloadFacts.length && (
          <li>
            <EmptyNote>None reported.</EmptyNote>
          </li>
        )}
      </ul>
      {payloadFacts.length > 0 && (
        <>
          <p className="mt-3 text-xs font-medium text-muted-foreground">Figures</p>
          <ul className="mt-1 space-y-2 text-sm">
            {payloadFacts.map((s) => {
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

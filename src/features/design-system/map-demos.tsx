import { useState } from "react";
import type { Incident, IncidentKind, IncidentPlace } from "@/entities/incident/types";
import { SituationMap } from "@/shared/ui/map/situation-map";
import { RowToggle } from "@/shared/ui/row-toggle";

const place = (
  id: string,
  name: string,
  lat: number,
  lon: number,
  precision: IncidentPlace["precision"],
): IncidentPlace => ({ id, name, country: "UA", lat, lon, precision });

const sample = (id: string, kind: IncidentKind, at: IncidentPlace): Incident => ({
  id,
  kind,
  weapons: ["drone"],
  place: at,
  reportedOn: "2025-03-01",
  systems: [],
  reports: [
    {
      source: "Example bulletin",
      quote: "Sample report.",
      reportedOn: "2025-03-01",
      readBy: "extraction",
    },
  ],
  outlets: 1,
});

const incidents: Incident[] = [
  sample("a", "strike", place("sample-a", "Sample town", 49.99, 36.23, "town")),
  sample("b", "shootdown", place("sample-b", "Sample port", 46.48, 30.73, "town")),
  sample("c", "sighting", place("sample-c", "Near sample town", 50.45, 30.52, "near")),
];

export function MapDemo() {
  const [selected, select] = useState<string | undefined>();
  return (
    <SituationMap
      incidents={incidents}
      selected={selected}
      onSelect={select}
      label="Map of three sample events"
      className="h-64"
    />
  );
}

export function RowToggleDemo() {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-md border border-border">
      <div className="relative flex items-center gap-3 px-3 py-2">
        <RowToggle
          open={open}
          onToggle={() => setOpen(!open)}
          controls="row-toggle-sample"
          label="Details for the sample system"
        />
        <a href="#main" className="relative z-10 font-semibold hover:text-primary">
          Sample system
        </a>
      </div>
      {open && (
        <p id="row-toggle-sample" className="border-t border-border px-3 py-2 text-sm">
          The whole row opens this; the name goes to its own page.
        </p>
      )}
    </div>
  );
}

import { INCIDENT_KINDS } from "@/entities/incident/types";
import { EVENT_KIND_LABEL } from "@/shared/ui/event-labels";
import { KindSymbol } from "@/shared/ui/map/kind-symbol";
import type { Example } from "./examples";
import { MapDemo, RowToggleDemo } from "./map-demos";

export const maps: Example[] = [
  [
    "SituationMap · MapLegend",
    "One mark per place, drawn as exactly as the reports state it. The legend explains only what the map shows. Always with a list beside it.",
    <MapDemo />,
    true,
  ],
  [
    "KindSymbol · KindShape",
    "Each kind of event has a shape and a colour, the same on the map, in filters and in lists.",
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {([...INCIDENT_KINDS, "mixed"] as const).map((kind) => (
        <li key={kind} className="inline-flex items-center gap-1.5">
          <KindSymbol kind={kind} />
          {kind === "mixed" ? "Several kinds" : EVENT_KIND_LABEL[kind]}
        </li>
      ))}
    </ul>,
  ],
  [
    "RowToggle",
    "For a row that opens and also holds a link: the button's area covers the row and the link lies above it.",
    <RowToggleDemo />,
  ],
];

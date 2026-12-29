import type { Drone, SupplyComponent } from "@/entities/drone/types";
import type { Procurement } from "@/entities/procurement/types";

export const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "UA",
  operators: [],
  propulsion: "Electric",
  summary: "s",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});
export const part = (over: Partial<SupplyComponent> = {}): SupplyComponent => ({
  part: "Engine",
  manufacturer: "",
  origin: "",
  ...over,
});
/** `notes` is the report's sentence; a stored record has the extraction's label before it. */
export const deal = (id: string, over: Partial<Procurement> = {}): Procurement =>
  ({
    id,
    company: "Unknown",
    amount: "$10 million",
    source: "Outlet",
    sourceId: `post-${id}`,
    ...over,
    ...(over.notes ? { notes: `Contract value: ${over.notes}` } : {}),
  }) as Procurement;

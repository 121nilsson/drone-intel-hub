import type { Drone, ExtractedSpec, Extraction } from "@/entities/drone/types";
import { captured, capturedAt, rawDispatch } from "./dispatch-capture";

export const reportText = "The fixture Lark drone weighs 3 kg. The fixture Swift drone spans 2 m.";
export const captureFixture = captured({ ...rawDispatch, text: reportText });
export const spec: ExtractedSpec = {
  key: "weight",
  label: "Weight",
  value: 3,
  unit: "kg",
  evidence: "weighs 3 kg",
};
export const specTwo: ExtractedSpec = {
  key: "wingspan",
  label: "Wingspan",
  value: 2,
  unit: "m",
  evidence: "spans 2 m",
};
export function droneFixture(id = "private-lark", name = "Fixture Lark"): Drone {
  return {
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "SE",
    operators: [],
    propulsion: "Unknown",
    summary: "Private document body",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: capturedAt,
    updatedAt: capturedAt,
  };
}
export const extraction: Extraction = {
  name: "Fixture Lark",
  matchId: "private-lark",
  domain: "Air",
  aliases: [],
  operators: [],
  specs: [spec],
  rfBands: [],
  confidence: 0.96,
  rationale: "synthetic",
};

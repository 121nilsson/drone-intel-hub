import { parseGazetteer, type Gazetteer } from "@/entities/incident/gazetteer";
import text from "./gazetteer.txt?raw";

let parsed: Gazetteer | undefined;

/** The place register (scripts/build-gazetteer.mjs), parsed on first use and kept. */
export const gazetteer = (): Gazetteer => (parsed ??= parseGazetteer(text));

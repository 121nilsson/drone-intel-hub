import type { Drone } from "@/entities/drone/types";
import { ewMatrix, kineticEnvelope } from "@/entities/normalization/ew-matrix";

/** What the threat matrix comes to in one direction, with what it rests on. */
export interface ThreatConclusion {
  text: string;
  basis: string;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Whether what `defender` fields reaches `target`, in one sentence. Undefined when the defender has
 * neither a jammer nor an engagement limit recorded: there is nothing to conclude from.
 */
export function threatConclusion(target: Drone, defender: Drone): ThreatConclusion | undefined {
  const { emitters, rows } = ewMatrix(target, defender);
  const kinetic = kineticEnvelope(target, defender);
  if (!emitters.length && !kinetic.length) return undefined;
  const said: string[] = [];
  const basis: string[] = [];
  if (emitters.length) {
    const links = rows.filter((r) => r.role !== "antijam");
    const n = (v: string) => links.filter((r) => r.verdict === v).length;
    const reached = n("jammed") + n("contested");
    const open = n("unknown");
    const known = emitters.filter((e) => e.freqMHz).length;
    if (!links.length) said.push(`${target.name} has no link recorded to jam`);
    else if (reached)
      said.push(
        `${defender.name} can jam ${reached} of ${target.name}'s ${plural(links.length, "link")}`,
      );
    else if (open === links.length)
      said.push(`whether ${defender.name} can jam ${target.name} cannot be told`);
    else said.push(`no recorded jammer of ${defender.name} reaches ${target.name}'s known links`);
    basis.push(`${plural(emitters.length, "jammer")}, ${known} with a frequency`);
  }
  if (kinetic.length) {
    const outside = kinetic.find((r) => r.verdict === "outside");
    const inside = kinetic.filter((r) => r.verdict === "in_envelope");
    said.push(
      outside
        ? `${target.name} is outside ${defender.name}'s limits on ${outside.check.toLowerCase()}`
        : inside.length
          ? `${target.name} is within ${defender.name}'s limits on ${inside.map((r) => r.check.toLowerCase()).join(" and ")}`
          : `whether ${defender.name} can engage ${target.name} cannot be told`,
    );
    basis.push(
      `${kinetic.filter((r) => r.verdict !== "unknown").length} of ${plural(kinetic.length, "engagement check")} with figures on both sides`,
    );
  }
  const text = said.join("; ");
  return {
    text: `${text[0]!.toUpperCase()}${text.slice(1)}.`,
    basis: `Based on ${basis.join(" and ")}.`,
  };
}

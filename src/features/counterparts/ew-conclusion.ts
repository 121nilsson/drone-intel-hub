import type { Drone, NameOf } from "@/entities/drone/types";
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
export function threatConclusion(
  target: Drone,
  defender: Drone,
  nameOf: NameOf = (d) => d.name,
): ThreatConclusion | undefined {
  const [them, us] = [nameOf(target), nameOf(defender)];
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
    if (!links.length) said.push(`${them} has no link recorded to jam`);
    else if (reached)
      said.push(`${us} can jam ${reached} of ${them}'s ${plural(links.length, "link")}`);
    else if (open === links.length) said.push(`whether ${us} can jam ${them} cannot be told`);
    else said.push(`no recorded jammer of ${us} reaches ${them}'s known links`);
    basis.push(`${plural(emitters.length, "jammer")}, ${known} with a frequency`);
  }
  if (kinetic.length) {
    const outside = kinetic.find((r) => r.verdict === "outside");
    const inside = kinetic.filter((r) => r.verdict === "in_envelope");
    said.push(
      outside
        ? `${them} is outside ${us}'s limits on ${outside.check.toLowerCase()}`
        : inside.length
          ? `${them} is within ${us}'s limits on ${inside.map((r) => r.check.toLowerCase()).join(" and ")}`
          : `whether ${us} can engage ${them} cannot be told`,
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

import type { LinkKind } from "./types";

/** How often a kind of link was right, among links read by hand against their quotes. */
export interface KindMeasurement {
  right: number;
  read: number;
  /** ISO date of the reading. */
  at: string;
  /** Only quotes a rule found in the stored posts were read, none that a reading gave. */
  foundOnly?: true;
}

export interface KindInfo {
  /** Read from the link's start: "Geran-2 carries Kometa-M". */
  label: string;
  /** Read from its end: "Kometa-M is carried by Geran-2". */
  inverse: string;
  /** The same two where all that is reported is that it was so earlier. */
  earlier?: { label: string; inverse: string };
  /** Among links whose quote names both ends. Absent: not measured. */
  measured?: KindMeasurement;
}

export const KINDS: Record<LinkKind, KindInfo> = {
  variant_of: { label: "is a variant of", inverse: "has the variant" },
  derived_from: { label: "is derived from", inverse: "is the origin of" },
  subsystem_of: { label: "is a subsystem of", inverse: "has the subsystem" },
  effector_for: { label: "is an effector for", inverse: "fires" },
  carried_by: { label: "is carried by", inverse: "carries" },
  counterpart_to: { label: "is a counterpart to", inverse: "is a counterpart to" },
  carries: {
    label: "has the part",
    inverse: "is a part of",
    earlier: { label: "had the part", inverse: "was a part of" },
    measured: { right: 146, read: 150, at: "2026-12-28" },
  },
  part_made_by: { label: "is made by", inverse: "makes the part" },
  made_by: {
    label: "is made by",
    inverse: "makes",
    // Before the rule (maker-quotes.ts) was made stricter for what this reading and a review found.
    measured: { right: 97, read: 100, at: "2026-12-29", foundOnly: true },
  },
  deal_for: {
    label: "is about",
    inverse: "is the subject of",
    // This and the next two: read by one who did not write the rules, without knowing which links
    // the rules kept, on deals the rules were not fitted to. A quote that settles nothing is not right.
    measured: { right: 42, read: 50, at: "2026-12-29" },
  },
  supplied_by: {
    label: "is supplied by",
    inverse: "supplies",
    measured: { right: 44, read: 50, at: "2026-12-29" },
  },
  bought_by: {
    label: "is bought by",
    inverse: "buys",
    // Every such link on the half of the deals that was read.
    measured: { right: 20, read: 20, at: "2026-12-29" },
  },
  in_part_family: { label: "shares its name with", inverse: "is the name of" },
  same_model_name: { label: "has the same model name as", inverse: "has the same model name as" },
  named_after_maker: { label: "carries the name of", inverse: "gives its name to" },
};

/** Under this share right, a kind's figure is a warning and a step along such a link costs more. */
const KIND_MIN_RIGHT = 0.9;

export const isWeakKind = (kind: LinkKind): boolean => {
  const m = KINDS[kind].measured;
  return !!m && m.right / m.read < KIND_MIN_RIGHT;
};

import {
  IMAGE_VECTOR_MODEL,
  type HeldOutResult,
  type PeopleClassifier,
} from "@/entities/media/people-filter";
import type { FilterVersion } from "@/shared/contracts/people-filter-repo";

/**
 * The people filter's first version, so it can act before there is anything to train on here. Fitted
 * on 2026-12-26 by `trainClassifier` on the numbers the shipped image model gave the pictures the
 * image reader had read by then, and judged on the held-out fifth. Fitted on the oldest 60 % instead
 * and judged on the newer pictures, the same method found 135 of 167 pictures of people and called 8
 * of 794 others people, 2 of them pictures of a system or a part of one.
 */
const HELD_OUT: HeldOutResult = {
  people: 110,
  caught: 91,
  others: 389,
  wrong: 1,
  hardware: 266,
  hardwareWrong: 1,
};

/** 512 little-endian floats. */
const WEIGHTS =
  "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";

export function seedVersion(): Pick<FilterVersion, "model" | "learned" | "heldOut" | "reason"> & {
  classifier: PeopleClassifier;
} {
  const bytes = Uint8Array.from(atob(WEIGHTS), (c) => c.charCodeAt(0));
  return {
    model: IMAGE_VECTOR_MODEL,
    classifier: {
      weights: new Float32Array(bytes.buffer),
      bias: -1.429183077319133,
      threshold: 0.5277487758427403,
    },
    learned: { people: 330, others: 1663, byAnalyst: 1 },
    heldOut: HELD_OUT,
    reason: `The version the app comes with. On pictures it has not learned from it finds ${HELD_OUT.caught} of ${HELD_OUT.people} pictures of people and calls ${HELD_OUT.wrong} of ${HELD_OUT.others} other pictures people.`,
  };
}

import type { LinkBasis } from "@/entities/link-graph/types";

/** Half the width of a node's mark. */
export const NODE_R = 15;
export const LINE_LOOK: Record<LinkBasis, { dash?: string }> = {
  quoted: {},
  recorded: { dash: "6 4" },
  grouped: { dash: "1.5 4" },
};
export const LINE_W = { one: 1.5, more: 3.5 };

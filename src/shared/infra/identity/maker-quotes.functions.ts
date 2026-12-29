import { createServerFn } from "@tanstack/react-start";

const checkTarget = (d: unknown): { target: string } => {
  const target = (d as { target?: unknown } | null)?.target;
  if (
    typeof target !== "string" ||
    !/^[^/]{1,200}\/(?:manufacturer|developer):[^/]{1,200}$/.test(target)
  )
    throw new Error("target must be one maker link: entry/role:organisation");
  return { target };
};

/** The owner's undo of the quotes found for one maker link, from its Ledger row. */
export const undoMakerQuote = createServerFn({ method: "POST" })
  .validator(checkTarget)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { undoMakerQuotes } = await import("./maker-quotes.server");
    return await undoMakerQuotes(data.target);
  });

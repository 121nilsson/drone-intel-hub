import { createServerFn } from "@tanstack/react-start";
import type { ExternalAnswersStatus } from "@/shared/contracts/external-answers";

/** The external known answers, for the Autonomy page. Read-only. */
export const fetchExternalAnswers = createServerFn({ method: "GET" }).handler(
  async (): Promise<ExternalAnswersStatus> => {
    const { externalAnswersStatus } = await import("./external-answers.server");
    return await externalAnswersStatus();
  },
);

/**
 * The owner's undo of an external answer, reachable from the Ledger and the panel: it leaves the
 * probes at their next run, and its Wikidata item and post are not paired again.
 */
export const undoExternalAnswer = createServerFn({ method: "POST" })
  .validator((d: { id: string }) => {
    if (
      !d ||
      typeof d.id !== "string" ||
      !d.id.startsWith("external-wikidata-") ||
      d.id.length > 200
    )
      throw new Error("id must be an external answer's id");
    return { id: d.id };
  })
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { undoExternalAnswer: undo } = await import("./external-answers.server");
    return await undo(data.id);
  });

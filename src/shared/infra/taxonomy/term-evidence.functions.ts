import { createServerFn } from "@tanstack/react-start";
import { TERM_EVIDENCE_BATCH, type TermEvidenceView } from "@/shared/contracts/taxonomy";

/** What the archive says about these open candidates, and whether the taxonomy loops are on. Read-only. */
export const fetchTermEvidence = createServerFn({ method: "POST" })
  .validator((d: { ids: string[] }) => {
    if (
      !Array.isArray(d?.ids) ||
      d.ids.length > TERM_EVIDENCE_BATCH ||
      !d.ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 400)
    )
      throw new Error("Invalid ids");
    return { ids: d.ids };
  })
  .handler(async ({ data }): Promise<TermEvidenceView | null> => {
    const { readTermEvidence } = await import("./term-evidence.server");
    return await readTermEvidence(data.ids);
  });

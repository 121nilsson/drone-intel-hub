import { useEffect, useRef, useState } from "react";
import type { LoopState, TermEvidence } from "@/entities/drone/taxonomy-candidates";
import { TERM_EVIDENCE_BATCH } from "@/shared/contracts/taxonomy";
import { fetchTermEvidence } from "@/shared/infra/taxonomy/term-evidence.functions";

/** "none": there is no archive to read. "failed": there is, and reading it failed. */
export type EvidenceState = "loading" | "none" | "failed" | TermEvidence;

/**
 * What the archive says about the candidates on screen, asked for once each. `loops` is null until
 * the server has said whether the taxonomy loops are on.
 */
export function useTermEvidence(ids: readonly string[]) {
  const [byId, setById] = useState<Record<string, EvidenceState>>({});
  const [loops, setLoops] = useState<LoopState | null>(null);
  const asked = useRef(new Set<string>());
  const key = ids.join("\n");

  useEffect(() => {
    const missing = key.split("\n").filter((id) => id && !asked.current.has(id));
    for (const id of missing) asked.current.add(id);
    const put = (batch: string[], state: (id: string) => EvidenceState) =>
      setById((now) => ({ ...now, ...Object.fromEntries(batch.map((id) => [id, state(id)])) }));
    for (let i = 0; i < missing.length; i += TERM_EVIDENCE_BATCH) {
      const batch = missing.slice(i, i + TERM_EVIDENCE_BATCH);
      fetchTermEvidence({ data: { ids: batch } })
        .then((view) => {
          if (view) setLoops({ healing: view.healing, drain: view.drain });
          put(batch, (id) => view?.byId[id] ?? "none");
        })
        .catch((e) => {
          console.error("[taxonomy] archive evidence unavailable", e);
          // Asked again the next time the row is shown.
          for (const id of batch) asked.current.delete(id);
          put(batch, () => "failed");
        });
    }
  }, [key]);

  return { of: (id: string): EvidenceState => byId[id] ?? "loading", loops };
}

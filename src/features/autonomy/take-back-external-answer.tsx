import { undoExternalAnswer } from "@/shared/infra/evaluation/external-answers.functions";
import { TakeBack } from "@/shared/ui/take-back";

/**
 * The owner's way back from a known answer the system took from Wikidata, on the Autonomy panel and
 * on the Ledger row that added it. The probes leave the answer out from their next run, and the same
 * Wikidata item and post are not paired again.
 */
export function TakeBackExternalAnswer({ id, onDone }: { id: string; onDone?: () => void }) {
  return (
    <TakeBack
      question="Take this known answer back? The probes stop grading the chain on it, and this Wikidata item and post are not paired again."
      taken="Taken back. The probes leave it out from their next run."
      run={() => undoExternalAnswer({ data: { id } })}
      {...(onDone ? { onDone } : {})}
    />
  );
}

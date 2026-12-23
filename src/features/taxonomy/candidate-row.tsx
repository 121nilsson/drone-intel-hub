import { useId, useState } from "react";
import {
  candidateWaits,
  type CandidateReach,
  type LoopState,
} from "@/entities/drone/taxonomy-candidates";
import type { StoredTaxonomyTerm, TaxonomyCandidate } from "@/entities/normalization/taxonomy";
import { Select } from "@/shared/ui/fields";
import { SourceRef, SystemChip } from "@/shared/ui/links";
import { Btn, Eyebrow } from "@/shared/ui/primitives";
import { TAXONOMIES, taxonomyLabel } from "./taxonomies";
import type { EvidenceState } from "./use-term-evidence";

const CHIPS = 4;

/**
 * One string no term covers: the systems it touches, a sentence that uses it, and what the loop
 * still lacks. Filing it by hand is folded away and starts from no choice, because nothing here is
 * evidence for one.
 */
export function CandidateRow({
  c,
  reach,
  evidence,
  loops,
  terms,
  onMap,
  onPromote,
  onReject,
}: {
  c: TaxonomyCandidate;
  reach: CandidateReach;
  evidence: EvidenceState;
  loops: LoopState | null;
  terms: readonly StoredTaxonomyTerm[];
  onMap: (term: StoredTaxonomyTerm) => void;
  onPromote: (taxonomy: string) => void;
  onReject: () => void;
}) {
  const [filing, setFiling] = useState(false);
  const { systems, unfiled } = reach;
  const read = typeof evidence === "string" ? undefined : evidence;
  return (
    <li className="space-y-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium">{c.rawTerm}</span>
        <span className="font-mono text-2xs text-muted-foreground">
          {taxonomyLabel(c.taxonomy)} · {c.occurrences} report{c.occurrences === 1 ? "" : "s"}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span>
          {systems.length
            ? `${systems.length} system${systems.length === 1 ? "" : "s"}, ${unfiled} with no term`
            : "No system's own text uses it now"}
        </span>
        {systems.slice(0, CHIPS).map((s) => (
          <SystemChip key={s.id} {...s} className="max-w-44" />
        ))}
        {systems.length > CHIPS && (
          <span className="text-muted-foreground">+{systems.length - CHIPS} more</span>
        )}
      </div>
      {evidence === "loading" ? (
        <p className="text-xs text-muted-foreground">Reading the archive…</p>
      ) : evidence === "failed" ? (
        <p className="text-xs text-muted-foreground">The archive could not be read just now.</p>
      ) : read?.quote ? (
        <figure className="space-y-1 text-xs">
          <blockquote className="text-muted-foreground">“{read.quote.passage}”</blockquote>
          <figcaption>
            <SourceRef source={read.quote.outlet} href={read.quote.url} className="max-w-64" />
          </figcaption>
        </figure>
      ) : (
        read && <p className="text-xs text-muted-foreground">No kept post uses the string.</p>
      )}
      {loops && (
        <div className="text-xs">
          <Eyebrow>Waits for</Eyebrow>
          {candidateWaits(c, read?.use, terms, loops, Date.now()).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      <Btn size="sm" variant="ghost" aria-expanded={filing} onClick={() => setFiling(!filing)}>
        {filing ? "Close" : "File it yourself"}
      </Btn>
      {filing && (
        <Filing c={c} terms={terms} onMap={onMap} onPromote={onPromote} onReject={onReject} />
      )}
    </li>
  );
}

function Filing({
  c,
  terms,
  onMap,
  onPromote,
  onReject,
}: {
  c: TaxonomyCandidate;
  terms: readonly StoredTaxonomyTerm[];
  onMap: (term: StoredTaxonomyTerm) => void;
  onPromote: (taxonomy: string) => void;
  onReject: () => void;
}) {
  const hint = useId();
  const [taxonomy, setTaxonomy] = useState(c.taxonomy);
  const [target, setTarget] = useState("");
  const term = terms.find((t) => t.id === target);
  return (
    <div className="inset-panel space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          size="sm"
          value={taxonomy}
          onChange={(e) => {
            setTaxonomy(e.target.value);
            setTarget("");
          }}
          aria-label={`Taxonomy for ${c.rawTerm}`}
        >
          {TAXONOMIES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </Select>
        <Select
          size="sm"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          aria-label={`Term for ${c.rawTerm}`}
        >
          <option value="">Choose a term…</option>
          {terms
            .filter((t) => t.taxonomy === taxonomy && t.status === "active")
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
        </Select>
        <Btn size="sm" disabled={!term} onClick={() => term && onMap(term)}>
          Map
        </Btn>
      </div>
      <div className="flex flex-wrap items-center gap-2" aria-describedby={hint}>
        <Btn size="sm" variant="ghost" onClick={() => onPromote(taxonomy)}>
          Make it a new term
        </Btn>
        <Btn size="sm" variant="danger" onClick={onReject}>
          Reject
        </Btn>
      </div>
      <p id={hint} className="text-xs text-muted-foreground">
        Map makes the string another name for the term. The system never makes a new term itself.
        Reject means the string names nothing.
      </p>
    </div>
  );
}

import { toast } from "sonner";
import {
  autoMappingInForce,
  returnedCandidate,
  withdrawnMapping,
  withoutAutoAlias,
} from "@/entities/drone/taxonomy-healing";
import {
  termId,
  type StoredTaxonomyTerm,
  type TaxonomyCandidate,
  type TaxonomySetAsideReason,
} from "@/entities/normalization/taxonomy";
import { useServices } from "@/shared/infra/use-services";
import { Btn, Panel } from "@/shared/ui/primitives";

/**
 * What the taxonomy loop did on its own (entities/drone/taxonomy-healing.ts), each with its way
 * back: a mapping can be undone, which keeps that term from the string for good, and a candidate
 * set aside can be returned to the open list.
 */

const SET_ASIDE_WHY: Record<TaxonomySetAsideReason, string> = {
  not_stated: "states no power plant",
  generic: "only a generic word",
  single_source: "one outlet in 30 days; a second outlet brings it back",
};

const day = (at: string | undefined) => at?.slice(0, 10) ?? "";

export function AutoMappedPanel({
  candidates,
  terms,
}: {
  candidates: readonly TaxonomyCandidate[];
  terms: readonly StoredTaxonomyTerm[];
}) {
  const { taxonomies, taxonomyCandidates } = useServices();
  const mapped = candidates.filter(autoMappingInForce);
  const label = (target: string) =>
    terms.find((t) => t.id === termId("propulsion", target))?.label ?? target;

  const undo = (c: TaxonomyCandidate) => {
    const target = c.auto?.target;
    if (!target) return;
    taxonomies.change(termId("propulsion", target), (fresh) => withoutAutoAlias(fresh, c.rawTerm));
    taxonomyCandidates.change(c.id, (fresh) =>
      withdrawnMapping(fresh, new Date().toISOString(), "an analyst undid it", "analyst"),
    );
    toast("Mapping undone", {
      description: `${c.rawTerm} is no longer ${label(target)}, and will not be mapped there again.`,
    });
  };

  return (
    <Panel title={`Mapped by the system (${mapped.length})`}>
      <p className="mb-3 text-xs text-muted-foreground">
        A string the lexicon did not know, mapped onto an existing term because two independent
        sources write a word of that term right next to it, none writes another, and at least half
        of the string's use in the newest 200 posts, each outlet counted once, stands next to a
        known drive. It became an alias of the term, and entries carrying it got the missing
        propulsion family. Rechecked weekly and withdrawn when the reports stop saying so or that
        share falls below a quarter. Undo takes the alias out, keeps this term from the string for
        good, and the next run clears the families it filled.
      </p>
      {mapped.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing mapped by the system yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {mapped.map((c) => (
            <li key={c.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-medium">{c.rawTerm}</span>
                <span className="text-sm">→ {label(c.auto!.target)}</span>
                <span className="font-mono text-2xs text-muted-foreground">
                  {c.auto!.sources} independent sources
                  {c.auto!.share === undefined
                    ? ""
                    : ` · ${Math.round(c.auto!.share * 100)} % of its use by a known drive`}
                  {" · "}
                  {day(c.auto!.at)}
                  {c.auto!.checkedAt && c.auto!.checkedAt !== c.auto!.at
                    ? ` · rechecked ${day(c.auto!.checkedAt)}`
                    : ""}
                </span>
                <Btn size="sm" variant="ghost" onClick={() => undo(c)}>
                  Undo
                </Btn>
              </div>
              {c.auto!.quotes[0] && (
                <p className="text-xs text-muted-foreground">“{c.auto!.quotes[0].passage}”</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function SetAsidePanel({ candidates }: { candidates: readonly TaxonomyCandidate[] }) {
  const { taxonomyCandidates } = useServices();
  const aside = candidates.filter((c) => c.status === "candidate" && c.setAside);
  if (!aside.length) return null;
  return (
    <Panel title={`Set aside (${aside.length})`}>
      <p className="mb-3 text-xs text-muted-foreground">
        Candidates that cannot resolve on their own. Not rejected: they resolve nothing while set
        aside, and Return puts one back on the open list.
      </p>
      <ul className="divide-y divide-border">
        {aside.map((c) => (
          <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
            <span className="font-medium">{c.rawTerm}</span>
            <span className="font-mono text-2xs text-muted-foreground">
              {SET_ASIDE_WHY[c.setAside!.reason]} · {day(c.setAside!.at)}
            </span>
            <Btn
              size="sm"
              variant="ghost"
              onClick={() => taxonomyCandidates.change(c.id, returnedCandidate)}
            >
              Return
            </Btn>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

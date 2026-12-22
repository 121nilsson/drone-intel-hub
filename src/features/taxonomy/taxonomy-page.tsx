import { useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  storedTerm,
  resolveTerm,
  type TaxonomyCandidate,
  type TaxonomyTerm,
} from "@/entities/normalization/taxonomy";
import { useServices, useTaxonomies, useTaxonomyCandidates } from "@/shared/infra/use-services";
import { Input, SearchInput, Select } from "@/shared/ui/fields";
import { SourceRef } from "@/shared/ui/links";
import { splitSourceLabel } from "@/shared/ui/source-label";
import { Btn, EmptyState, Loading, PageTitle, Panel, Eyebrow } from "@/shared/ui/primitives";
import { isOpenCandidate } from "@/entities/drone/taxonomy-healing";
import { AutoMappedPanel, SetAsidePanel } from "./taxonomy-auto-panels";

const taxonomyLabel = (taxonomy: string) =>
  TAXONOMY_GUIDANCE[taxonomy as keyof typeof TAXONOMY_GUIDANCE]?.label ?? taxonomy;

/** A candidate's sources as name + link, one per outlet. */
function uniqueSources(sources: TaxonomyCandidate["sources"]) {
  const seen = new Set<string>();
  const out: { key: string; name: string; url?: string }[] = [];
  for (const { source } of sources) {
    const { name, url } = splitSourceLabel(source);
    // One entry per outlet: the same outlet under ten article URLs is one source to the reader.
    const key = name.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, name, ...(url ? { url } : {}) });
  }
  return out;
}

/** The first few sources, then a count: a term seen in 57 posts listed all 57. */
function SourceList({ sources }: { sources: ReturnType<typeof uniqueSources> }) {
  const shown = sources.slice(0, 4);
  return (
    <>
      {shown.map((s) => (
        <SourceRef key={s.key} source={s.name} href={s.url} className="max-w-64" />
      ))}
      {sources.length > shown.length && (
        <span
          title={sources
            .slice(shown.length)
            .map((s) => s.name)
            .join(", ")}
        >
          +{sources.length - shown.length} more
        </span>
      )}
    </>
  );
}

function slug(raw: string) {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u0400-\u04ff]+/g, "-")
      .replace(/^-|-$/g, "") || "term"
  );
}

function recommendCandidate(candidate: TaxonomyCandidate, options: TaxonomyTerm[]) {
  // resolveTerm returns one canonical id when the raw text uniquely matches an alias.
  const resolution = resolveTerm(candidate.rawTerm, candidate.taxonomy, options);
  if (resolution.canonicalId) {
    const match = options.find((t) => t.canonicalId === resolution.canonicalId);
    return {
      canonicalId: resolution.canonicalId,
      label: match?.label ?? resolution.canonicalId,
      confidence: resolution.confidence,
    };
  }
  const sameSlug = options.find((t) => t.canonicalId === slug(candidate.rawTerm));
  return sameSlug
    ? { canonicalId: sameSlug.canonicalId, label: sameSlug.label, confidence: 0.6 }
    : null;
}

function candidateNoiseScore(rawTerm: string): number {
  const t = rawTerm.toLowerCase();
  if (t.length < 2) return -30;
  // Long free-form text is much more likely to be report prose than a vehicle trait.
  const wordCount = t.split(/\s+/).filter((w) => w.length > 1).length;
  if (wordCount >= 5) return -25;
  if (/brigade|battalion|regiment|news|agency|ministry|operator|report|city|region|force/i.test(t))
    return -25;
  return 0;
}

function candidateReviewScore(candidate: TaxonomyCandidate, options: TaxonomyTerm[]) {
  const recommendation = recommendCandidate(candidate, options);
  let score = recommendation ? 100 : 0;
  score += Math.min(candidate.occurrences, 25);
  score += candidateNoiseScore(candidate.rawTerm);
  return score;
}

const TAXONOMY_GUIDANCE = {
  propulsion: {
    label: "Propulsion / drive mode",
    summary:
      "How the whole system moves: electrical, internal-combustion, jet, turbofan, turboprop, hybrid, rocket, waterjet, outboard, or unpowered. Electric and waterjet answer different movement questions, so both can be canonical.",
    examples: "Map 'BLDC' to electric, 'outboard motor' to outboard, '2-stroke' to piston.",
  },
  installation: {
    label: "Platform / installation",
    summary:
      "The platform or airframe and how it is mounted: multirotor, fixed-wing, VTOL, tracked, wheeled, mast-mounted, vehicle-dome, etc. Separate from propulsion.",
    examples: "Map 'tracks' to tracked and 'multicopter' to multirotor.",
  },
  protocol: {
    label: "RF / link protocol",
    summary:
      "Comms, jamming, telemetry, CRPA and navigation protocols. Values come from the raw text and are kept separate from movement terms.",
    examples: "Map 'Kometa' to CRPA and 'Express LRS' to ExpressLRS.",
  },
};

function recommendTaxonomy(candidate: TaxonomyCandidate, terms: TaxonomyTerm[]) {
  let best: { taxonomy: string; canonicalId: string; label: string; confidence: number } | null =
    null;
  for (const taxonomy of ["propulsion", "installation", "protocol"]) {
    const options = terms.filter((t) => t.taxonomy === taxonomy && t.status === "active");
    const resolution = resolveTerm(candidate.rawTerm, taxonomy, options);
    if (resolution.canonicalId && (!best || resolution.confidence > best.confidence)) {
      const match = options.find((t) => t.canonicalId === resolution.canonicalId);
      best = {
        taxonomy,
        canonicalId: resolution.canonicalId,
        label: match?.label ?? resolution.canonicalId,
        confidence: resolution.confidence,
      };
    }
  }
  // Common sight reports: these look like platform mobility, not energy/drive.
  if (!best && /4x4|4wd|awd|wheeled/i.test(candidate.rawTerm)) {
    best = { taxonomy: "installation", canonicalId: "wheeled", label: "Wheeled", confidence: 0.8 };
  }
  // A generic propeller usually describes an airframe/thrust arrangement, not an engine cycle.
  if (!best && /^propellers?$/i.test(candidate.rawTerm.trim())) {
    best = {
      taxonomy: "installation",
      canonicalId: "fixed-wing",
      label: "Fixed wing",
      confidence: 0.6,
    };
  }
  return best;
}
export function TaxonomyPage() {
  const terms = useTaxonomies();
  const candidates = useTaxonomyCandidates();
  const { taxonomies, taxonomyCandidates, attached } = useServices();
  const [target, setTarget] = useState<Record<string, string>>({});
  const [targetTaxonomy, setTargetTaxonomy] = useState<Record<string, string>>({});
  const [aliasFor, setAliasFor] = useState(terms[0]?.id ?? "");
  const [alias, setAlias] = useState("");
  // The candidate whose pickers are open on a phone; from sm up every row has room for its own.
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"score" | "occurrences" | "term">("score");
  const openAll = candidates.filter(isOpenCandidate);
  const open = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? openAll.filter((c) =>
          `${c.rawTerm} ${c.sources.map((s) => s.source).join(" ")}`.toLowerCase().includes(q),
        )
      : openAll;
    const scored = filtered.map((c) => ({ c, score: candidateReviewScore(c, terms) }));
    scored.sort((a, b) => {
      if (sortBy === "occurrences") return b.c.occurrences - a.c.occurrences;
      if (sortBy === "term") return a.c.rawTerm.localeCompare(b.c.rawTerm);
      return b.score - a.score;
    });
    return scored.map((x) => x.c);
  }, [openAll, query, sortBy, terms]);
  const activeTerms = terms.filter((t) => t.status === "active");
  const aliasTerm = terms.find((t) => t.id === aliasFor);
  // Surfaced as inline text next to the button, which is disabled for it — otherwise pressing
  // Add on an existing phrase would simply do nothing at all.
  const duplicateAlias =
    !!aliasTerm &&
    !!alias.trim() &&
    aliasTerm.aliases.some((a) => a.toLowerCase() === alias.trim().toLowerCase());

  const mapTo = (id: string, taxonomy: string, rawTerm: string, canonicalId: string) => {
    const term = terms.find((t) => t.taxonomy === taxonomy && t.canonicalId === canonicalId);
    if (term && !term.aliases.some((a) => a.toLowerCase() === rawTerm.toLowerCase())) {
      taxonomies.upsertTerm({
        ...term,
        aliases: [...term.aliases, rawTerm],
        origin: "db",
        updatedAt: new Date().toISOString(),
      });
    }
    taxonomyCandidates.resolve(id, "mapped", canonicalId);
    toast("Term mapped", {
      description: `${rawTerm} → ${term?.label ?? canonicalId}`,
      action: { label: "Undo", onClick: () => taxonomyCandidates.unresolve(id) },
    });
  };

  const promote = (id: string, taxonomy: string, rawTerm: string) => {
    const canonicalId = slug(rawTerm);
    taxonomies.upsertTerm(
      storedTerm(
        {
          taxonomy,
          canonicalId,
          label: rawTerm,
          aliases: [rawTerm],
          status: "active",
          origin: "db",
        },
        { updatedAt: new Date().toISOString() },
      ),
    );
    taxonomyCandidates.resolve(id, "promoted", canonicalId);
    toast("Term promoted", {
      description: `${rawTerm} → ${canonicalId}`,
      action: { label: "Undo", onClick: () => taxonomyCandidates.unresolve(id) },
    });
  };

  // The candidate list and alias pickers are store-backed; until it attaches they read empty.
  if (!attached) return <Loading label="Loading terminology…" />;

  return (
    <div className="space-y-6">
      <PageTitle subtitle="Unknown propulsion and installation terms are candidates. The system maps a propulsion string onto an existing term when the reports settle it, and sets aside what cannot resolve; it never makes a new term. Map, promote or reject the rest yourself.">
        Taxonomy
      </PageTitle>
      <Panel title="Canonical taxonomies">
        <div className="grid gap-3 md:grid-cols-3">
          {Object.entries(TAXONOMY_GUIDANCE).map(([taxonomy, info]) => (
            <div key={taxonomy} className="inset-panel p-3">
              <Eyebrow>{taxonomy}</Eyebrow>
              <h2 className="mt-1 text-sm font-semibold">{info.label}</h2>
              <p className="mt-2 text-xs text-muted-foreground">{info.summary}</p>
              <p className="mt-2 font-mono text-[11px] text-muted-foreground">
                Examples: {info.examples}
              </p>
              <p className="mt-2 text-xs">
                Active terms:{" "}
                {terms.filter((t) => t.taxonomy === taxonomy && t.status === "active").length}
              </p>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title={`Candidates (${open.length})`}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SearchInput
            label="Filter candidates"
            value={query}
            onChange={setQuery}
            placeholder="Filter candidates…"
            className="min-w-40 flex-1"
          />
          <Select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as "score" | "occurrences" | "term")}
            aria-label="Sort candidates"
          >
            <option value="score">Sort: review score</option>
            <option value="occurrences">Sort: occurrences</option>
            <option value="term">Sort: term</option>
          </Select>
        </div>
        {open.length === 0 && (
          <EmptyState>
            {openAll.length ? "No candidates match the filter." : "No unresolved terms."}
          </EmptyState>
        )}
        <ul className="divide-y divide-border">
          {open.map((c) => {
            const taxonomyHint = recommendTaxonomy(c, terms);
            const chosenTaxonomy = targetTaxonomy[c.id] || taxonomyHint?.taxonomy || c.taxonomy;
            const options = terms.filter(
              (t) => t.taxonomy === chosenTaxonomy && t.status === "active",
            );
            const recommendation = recommendCandidate(c, options);
            const chosen =
              target[c.id] ||
              (taxonomyHint?.taxonomy === chosenTaxonomy ? taxonomyHint?.canonicalId : undefined) ||
              recommendation?.canonicalId ||
              options[0]?.canonicalId ||
              "";
            const folded = editing !== c.id;
            return (
              <li key={c.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-medium">{c.rawTerm}</span>
                  <span className="font-mono text-2xs text-muted-foreground">
                    {c.occurrences} seen · score{" "}
                    <span title="Higher is more likely to be a real trait">
                      {candidateReviewScore(c, terms)}
                    </span>{" "}
                    · found as {taxonomyLabel(c.taxonomy)}
                  </span>
                </div>
                {taxonomyHint && (
                  <p className="font-mono text-xs text-accent">
                    Suggested: {taxonomyLabel(taxonomyHint.taxonomy)} / {taxonomyHint.label} (
                    {Math.round(taxonomyHint.confidence * 100)}%)
                  </p>
                )}
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {c.sources.length ? (
                    <SourceList sources={uniqueSources(c.sources)} />
                  ) : (
                    <span>No source recorded</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    size="sm"
                    className={cn(folded && "hidden sm:block")}
                    value={chosenTaxonomy}
                    onChange={(e) => {
                      setTargetTaxonomy((prev) => ({ ...prev, [c.id]: e.target.value }));
                      setTarget((prev) => ({ ...prev, [c.id]: "" }));
                    }}
                    aria-label={`Taxonomy for ${c.rawTerm}`}
                  >
                    {["propulsion", "installation", "protocol"].map((taxonomy) => (
                      <option key={taxonomy} value={taxonomy}>
                        {taxonomyLabel(taxonomy)}
                      </option>
                    ))}
                  </Select>
                  <Select
                    size="sm"
                    className={cn(folded && "hidden sm:block")}
                    value={chosen}
                    onChange={(e) => setTarget((prev) => ({ ...prev, [c.id]: e.target.value }))}
                    aria-label={`Canonical term for ${c.rawTerm}`}
                  >
                    {options.map((t) => (
                      <option key={t.id} value={t.canonicalId}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                  <Btn
                    size="sm"
                    variant="ghost"
                    disabled={!chosen}
                    title="Resolve this phrase to the chosen canonical term from now on"
                    onClick={() => mapTo(c.id, chosenTaxonomy, c.rawTerm, chosen)}
                  >
                    Map
                    {/* Without the pickers in sight the button says where the phrase goes. */}
                    {folded && chosen && (
                      <span className="sm:hidden">
                        to {options.find((t) => t.canonicalId === chosen)?.label ?? chosen}
                      </span>
                    )}
                  </Btn>
                  <Btn
                    size="sm"
                    className={cn(folded && "hidden sm:inline-flex")}
                    title="Add this phrase as a new canonical term - only when nothing above fits"
                    onClick={() => promote(c.id, chosenTaxonomy, c.rawTerm)}
                  >
                    Promote as new
                  </Btn>
                  <Btn
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      taxonomyCandidates.resolve(c.id, "rejected");
                      toast("Term rejected", {
                        description: c.rawTerm,
                        action: {
                          label: "Undo",
                          onClick: () => taxonomyCandidates.unresolve(c.id),
                        },
                      });
                    }}
                  >
                    Reject
                  </Btn>
                  <Btn
                    size="sm"
                    variant="quiet"
                    className="sm:hidden"
                    aria-expanded={!folded}
                    aria-label={`${folded ? "Change where to map" : "Close the choices for"} ${c.rawTerm}`}
                    onClick={() => setEditing(folded ? c.id : null)}
                  >
                    {folded ? "Edit" : "Done"}
                  </Btn>
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
      <AutoMappedPanel candidates={candidates} terms={terms} />
      <SetAsidePanel candidates={candidates} />
      <Panel title="Aliases">
        <p className="mb-3 text-xs text-muted-foreground">
          Aliases mean: "next time this raw phrase appears, resolve it to the canonical term." Use
          Map on a candidate for one phrase or many repeated phrases; promote only when no current
          canonical fits; reject noise. This panel manually attaches extra synonyms to an already
          canonical term.
        </p>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const term = terms.find((t) => t.id === aliasFor);
            const next = alias.trim();
            if (!term || !next) return;
            if (!term.aliases.some((a) => a.toLowerCase() === next.toLowerCase())) {
              taxonomies.upsertTerm({
                ...term,
                aliases: [...term.aliases, next],
                origin: "db",
                updatedAt: new Date().toISOString(),
              });
              toast("Alias added", { description: `“${next}” → ${term.label}` });
            } else {
              // A silent no-op button looks broken; say why nothing happened.
              toast(`“${next}” is already an alias of ${term.label}`);
            }
            setAlias("");
          }}
        >
          <Select
            value={aliasFor || ""}
            onChange={(e) => setAliasFor(e.target.value)}
            aria-label="Attach alias to term"
          >
            {!activeTerms.length && <option value="">No active terms yet</option>}
            {activeTerms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.taxonomy}: {t.label}
              </option>
            ))}
          </Select>
          <Input
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder="New alias"
            aria-label="New alias"
            disabled={!activeTerms.length}
            className="w-auto flex-1 sm:max-w-xs"
          />
          <Btn type="submit" disabled={!alias.trim() || !aliasFor || duplicateAlias}>
            Add alias
          </Btn>
          {duplicateAlias && (
            <span className="text-xs text-muted-foreground">
              Already an alias of {terms.find((t) => t.id === aliasFor)?.label}.
            </span>
          )}
        </form>
      </Panel>
    </div>
  );
}

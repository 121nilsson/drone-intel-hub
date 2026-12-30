import { useMemo, useState } from "react";
import { toast } from "sonner";
import { byReach, candidateReach, systemsPerTerm } from "@/entities/drone/taxonomy-candidates";
import { isOpenCandidate } from "@/entities/drone/taxonomy-healing";
import {
  storedTerm,
  termId,
  type StoredTaxonomyTerm,
  type TaxonomyCandidate,
} from "@/entities/normalization/taxonomy";
import {
  useDrones,
  useServices,
  useTaxonomies,
  useTaxonomyCandidates,
  useSystemNames,
} from "@/shared/infra/use-services";
import { SearchInput } from "@/shared/ui/fields";
import { Btn, EmptyState, Loading, PageTitle, Panel } from "@/shared/ui/primitives";
import { AliasForm } from "./alias-form";
import { CandidateRow } from "./candidate-row";
import { AutoMappedPanel, SetAsidePanel } from "./taxonomy-auto-panels";
import { TermLists } from "./term-lists";
import { useTermEvidence } from "./use-term-evidence";

/** Rows shown at a time; the archive is read only for those on screen. */
const PAGE = 15;

const slug = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0400-\u04ff]+/g, "-")
    .replace(/^-|-$/g, "") || "term";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function TaxonomyPage() {
  const terms = useTaxonomies();
  const candidates = useTaxonomyCandidates();
  const drones = useDrones();
  const names = useSystemNames();
  const { taxonomies, taxonomyCandidates, attached } = useServices();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);

  const systems = useMemo(() => systemsPerTerm(drones), [drones]);
  const open = useMemo(() => candidates.filter(isOpenCandidate), [candidates]);
  const reach = useMemo(() => candidateReach(open, drones), [open, drones]);
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return open
      .filter((c) =>
        [
          c.rawTerm,
          ...c.sources.map((s) => s.source),
          ...reach.get(c.id)!.systems.flatMap((s) => [s.name, names.of(s)]),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
      .sort(byReach(reach));
  }, [open, query, reach, names]);
  const shown = found.slice(0, limit);
  const evidence = useTermEvidence(attached ? shown.map((c) => c.id) : []);

  // The candidates and terms come from the store; until it attaches they read empty.
  if (!attached) return <Loading label="Loading terminology…" />;

  const addName = (term: StoredTaxonomyTerm, name: string) =>
    taxonomies.change(term.id, (fresh) =>
      fresh.aliases.some((a) => same(a, name))
        ? fresh
        : {
            ...fresh,
            aliases: [...fresh.aliases, name],
            origin: "db",
            updatedAt: new Date().toISOString(),
          },
    );

  const map = (c: TaxonomyCandidate, term: StoredTaxonomyTerm) => {
    const added = !term.aliases.some((a) => same(a, c.rawTerm));
    addName(term, c.rawTerm);
    taxonomyCandidates.resolve(c.id, "mapped", term.canonicalId);
    toast("Term mapped", {
      description: `${c.rawTerm} → ${term.label}`,
      action: {
        label: "Undo",
        onClick: () => {
          // Left on the term, the name would file the string again on the loop's next run.
          if (added)
            taxonomies.change(term.id, (fresh) => ({
              ...fresh,
              aliases: fresh.aliases.filter((a) => !same(a, c.rawTerm)),
            }));
          taxonomyCandidates.unresolve(c.id);
        },
      },
    });
  };

  const promote = (c: TaxonomyCandidate, taxonomy: string) => {
    const canonicalId = slug(c.rawTerm);
    const id = termId(taxonomy, canonicalId);
    const existing = terms.find((t) => t.id === id && t.status === "active");
    // A term by that name is already there: writing a new one would replace its other names.
    if (existing) return map(c, existing);
    taxonomies.upsertTerm(
      storedTerm(
        {
          taxonomy,
          canonicalId,
          label: c.rawTerm,
          aliases: [c.rawTerm],
          status: "active",
          origin: "db",
        },
        { updatedAt: new Date().toISOString() },
      ),
    );
    taxonomyCandidates.resolve(c.id, "promoted", canonicalId);
    toast("New term made", {
      description: c.rawTerm,
      action: {
        label: "Undo",
        onClick: () => {
          taxonomies.change(id, (fresh) => ({ ...fresh, status: "rejected" }));
          taxonomyCandidates.unresolve(c.id);
        },
      },
    });
  };

  const reject = (c: TaxonomyCandidate) => {
    taxonomyCandidates.resolve(c.id, "rejected");
    toast("Term rejected", {
      description: c.rawTerm,
      action: { label: "Undo", onClick: () => taxonomyCandidates.unresolve(c.id) },
    });
  };

  return (
    <div className="space-y-6">
      <PageTitle subtitle="The words the catalogue files propulsion, platform and radio links under, how many systems each covers, and the strings not settled yet.">
        Taxonomy
      </PageTitle>
      <TermLists terms={terms} systems={systems} />
      <Panel title={`Strings not settled yet (${open.length})`}>
        <p className="mb-3 text-xs text-muted-foreground">
          The ones that touch the most systems come first. The system files a propulsion string by
          itself once the reports settle it; filing one here overrides that.
        </p>
        {open.length > 0 && (
          <SearchInput
            label="Filter strings"
            value={query}
            onChange={(q) => {
              setQuery(q);
              setLimit(PAGE);
            }}
            placeholder="Filter by string, system or outlet…"
            className="mb-4 max-w-sm"
          />
        )}
        {found.length === 0 && (
          <EmptyState>
            {open.length ? "No string matches the filter." : "Every string is filed."}
          </EmptyState>
        )}
        <ul className="divide-y divide-border">
          {shown.map((c) => (
            <CandidateRow
              key={c.id}
              c={c}
              reach={reach.get(c.id)!}
              evidence={evidence.of(c.id)}
              loops={evidence.loops}
              terms={terms}
              onMap={(term) => map(c, term)}
              onPromote={(taxonomy) => promote(c, taxonomy)}
              onReject={() => reject(c)}
            />
          ))}
        </ul>
        {found.length > shown.length && (
          <Btn className="mt-4" variant="ghost" onClick={() => setLimit(limit + PAGE)}>
            Show {Math.min(PAGE, found.length - shown.length)} more of {found.length - shown.length}
          </Btn>
        )}
      </Panel>
      <AutoMappedPanel candidates={candidates} terms={terms} />
      <SetAsidePanel candidates={candidates} />
      <AliasForm terms={terms} onAdd={addName} />
    </div>
  );
}

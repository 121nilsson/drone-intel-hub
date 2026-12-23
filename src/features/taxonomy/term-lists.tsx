import { Link } from "@tanstack/react-router";
import type { StoredTaxonomyTerm } from "@/entities/normalization/taxonomy";
import { Eyebrow, Num, Panel } from "@/shared/ui/primitives";
import { TAXONOMIES } from "./taxonomies";

/** Every active term with the systems filed under it, the most used first. */
export function TermLists({
  terms,
  systems,
}: {
  terms: readonly StoredTaxonomyTerm[];
  systems: ReadonlyMap<string, number>;
}) {
  return (
    <Panel title="Terms">
      <div className="grid gap-x-6 gap-y-5 lg:grid-cols-3">
        {TAXONOMIES.map((t) => {
          const active = terms
            .filter((x) => x.taxonomy === t.id && x.status === "active")
            .map((term) => ({ term, n: systems.get(term.id) ?? 0 }))
            .sort((a, b) => b.n - a.n || a.term.label.localeCompare(b.term.label));
          const used = active.filter((x) => x.n > 0);
          const unused = active.filter((x) => x.n === 0);
          return (
            <section key={t.id} aria-label={t.label} className="min-w-0">
              <Eyebrow>
                {t.label} · {active.length} terms
              </Eyebrow>
              <p className="mt-1 text-xs text-muted-foreground">{t.answers}</p>
              <ul className="mt-2 divide-y divide-border">
                {used.map(({ term, n }) => (
                  <li
                    key={term.id}
                    className="flex items-baseline justify-between gap-3 py-1.5 text-sm"
                  >
                    <Link
                      to="/catalog"
                      search={{ [t.param]: term.canonicalId }}
                      className="min-w-0 text-primary hover:underline"
                    >
                      {term.label}
                    </Link>
                    <Num className="shrink-0 text-xs text-muted-foreground">
                      {n} system{n === 1 ? "" : "s"}
                    </Num>
                  </li>
                ))}
              </ul>
              {unused.length > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  No system yet: {unused.map((x) => x.term.label).join(", ")}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </Panel>
  );
}

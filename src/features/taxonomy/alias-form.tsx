import { useState } from "react";
import { toast } from "sonner";
import type { StoredTaxonomyTerm } from "@/entities/normalization/taxonomy";
import { Input, Select } from "@/shared/ui/fields";
import { Btn, Panel } from "@/shared/ui/primitives";
import { taxonomyLabel } from "./taxonomies";

/** Adds another name to a term that already exists, for a string no report has brought up yet. */
export function AliasForm({
  terms,
  onAdd,
}: {
  terms: readonly StoredTaxonomyTerm[];
  onAdd: (term: StoredTaxonomyTerm, alias: string) => void;
}) {
  const [target, setTarget] = useState("");
  const [alias, setAlias] = useState("");
  const term = terms.find((t) => t.id === target);
  const next = alias.trim();
  // Said beside the button, which is disabled for it: a press that does nothing looks broken.
  const known = !!term && term.aliases.some((a) => a.toLowerCase() === next.toLowerCase());
  return (
    <Panel title="Add another name for a term">
      <p className="mb-3 text-xs text-muted-foreground">
        The next report that uses the name is read as the term.
      </p>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!term || !next || known) return;
          onAdd(term, next);
          toast("Name added", { description: `“${next}” → ${term.label}` });
          setAlias("");
        }}
      >
        <Select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Term">
          <option value="">Choose a term…</option>
          {terms
            // Radio and link protocols are read by the built-in list alone, so a name added to one
            // of them would change nothing.
            .filter((t) => t.status === "active" && t.taxonomy !== "protocol")
            .map((t) => (
              <option key={t.id} value={t.id}>
                {taxonomyLabel(t.taxonomy)}: {t.label}
              </option>
            ))}
        </Select>
        <Input
          value={alias}
          onChange={(e) => setAlias(e.target.value)}
          placeholder="New name"
          aria-label="New name"
          className="w-auto min-w-40 flex-1 sm:max-w-xs"
        />
        <Btn type="submit" disabled={!next || !term || known}>
          Add
        </Btn>
        {known && next && (
          <span className="text-xs text-muted-foreground">Already a name of {term.label}.</span>
        )}
      </form>
    </Panel>
  );
}

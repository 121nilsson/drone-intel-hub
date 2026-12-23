import { useServerFn } from "@tanstack/react-start";
import { useMemo, useRef, useState } from "react";
import { duplicateGroupStandings } from "@/entities/drone/duplicate-standing";
import { applyReference } from "@/features/catalog/reference-import";
import { useAttached, useDrones, useServices } from "@/shared/infra/use-services";
import { fetchWikipediaReference } from "@/shared/infra/wikipedia/functions";
import { ContextChart } from "@/shared/ui/charts/context-chart";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Btn, Panel } from "@/shared/ui/primitives";
import { DuplicatesPanel } from "./duplicates-panel";
import { RetiredEntries } from "./retired-entries";

/**
 * Keeping the catalogue in order: how well its fields are filled, the entries that may be the same
 * system, the ones the system retired, and the reference imports. The system does the first three
 * by itself, so they stand with the engine and not in front of the list an analyst reads.
 */
export function CatalogUpkeep() {
  const drones = useDrones();
  const attached = useAttached();
  const { drones: repo } = useServices();
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const importingRef = useRef(false);
  const fetchReference = useServerFn(fetchWikipediaReference);

  async function importReference() {
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    setImportNote(null);
    try {
      const res = await fetchReference();
      if (!res.ok) {
        setImportNote(res.error);
        return;
      }
      const report = applyReference(repo.list(), res.cards);
      for (const drone of report.changed) repo.upsert(drone);
      const skipped = report.skipped + res.skipped;
      const tail = res.truncated ? ", truncated" : "";
      setImportNote(
        `created ${report.created}, enriched ${report.enriched}, linked ${report.linked}, skipped ${skipped}, spec figures ${report.specClaims}${tail}`,
      );
    } catch (e) {
      setImportNote(e instanceof Error ? e.message : "Reference import failed");
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  }
  // Same name in another spelling, a name that is another entry's alias, or one Wikidata item.
  // The page reads the view; the gate also reads the stored documents, which hold the merge
  // history the view folds away. A group whose every pair is answered is not a duplicate.
  const duplicates = useMemo(() => duplicateGroupStandings(drones, repo.list()), [repo, drones]);

  if (!attached) return null;
  const { open, keptApart } = duplicates;
  return (
    <Panel id="catalog-upkeep" title="Catalogue upkeep">
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          The system merges duplicates and retires names that are not systems by itself. You can
          step in here.
        </p>
        <ContextChart id={23} label="Field coverage" />
        {(open.length > 0 || keptApart.length > 0) && (
          <DisclosureRow
            as="div"
            title="Possible duplicate groups"
            count={open.length}
            {...(keptApart.length
              ? { meta: `${keptApart.length} pair${keptApart.length === 1 ? "" : "s"} kept apart` }
              : {})}
            open={showDuplicates}
            onToggle={() => setShowDuplicates((v) => !v)}
          >
            <DuplicatesPanel open={open} keptApart={keptApart} />
          </DisclosureRow>
        )}
        <RetiredEntries />
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Btn
            size="sm"
            variant="ghost"
            disabled={importing}
            onClick={() => void importReference()}
          >
            {importing ? "Importing…" : "Import reference catalog"}
          </Btn>
          <Btn
            size="sm"
            variant="ghost"
            title="Adds seeded reference systems this catalog does not have. Never re-adds one an analyst merged or deleted away."
            onClick={() => {
              const added = repo.addMissingDefaults?.() ?? 0;
              setImportNote(
                added
                  ? `Loaded ${added} missing reference ${added === 1 ? "system" : "systems"}`
                  : "No missing reference systems",
              );
            }}
          >
            Load missing
          </Btn>
          {importNote && (
            <p className="w-full font-mono text-xs text-muted-foreground" role="status">
              {importNote}
            </p>
          )}
        </div>
      </div>
    </Panel>
  );
}

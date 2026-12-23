import type { SupportPost } from "@/entities/drone/alias-support";
import { termQuote, type TermEvidence } from "@/entities/drone/taxonomy-candidates";
import { termUse } from "@/entities/drone/taxonomy-healing";
import {
  SEEDED_TERMS,
  storedTerm,
  type StoredTaxonomyTerm,
} from "@/entities/normalization/taxonomy";
import type { TermEvidenceView } from "@/shared/contracts/taxonomy";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import {
  loadIndependence,
  type LoadedIndependence,
} from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * What the archive says about open taxonomy candidates, for the Taxonomy page: read with the
 * loop's own functions (termUse, the same posts and the same independence count), so what the page
 * says is missing is what the loop will find missing. Reads only; nothing is written.
 */

/** As many posts per string as the loop reads (taxonomy-healing.server.ts). */
const POSTS_PER_TERM = 200;
/** The independence count reads the archive's last months; one answer serves a page of candidates. */
const INDEPENDENCE_TTL_MS = 10 * 60_000;

let independence: { at: number; loaded: Promise<LoadedIndependence> } | undefined;

/** Null when the storage has no archive to read. A candidate that is gone is left out. */
export async function readTermEvidence(ids: readonly string[]): Promise<TermEvidenceView | null> {
  const { backend, verification } = serverServices();
  if (!backend.capabilities.sql) return null;
  const documents = await backend.documents();
  const [candidates, stored] = await Promise.all([
    documents.loadByIds("taxonomy_candidates", [...ids]),
    documents.load("taxonomies"),
  ]);
  // A stored term replaces the seed with its id, as in the taxonomy repository.
  const terms = new Map<string, StoredTaxonomyTerm>(
    [...SEEDED_TERMS.map((t) => storedTerm(t)), ...(stored ?? []).map((r) => r.doc)].map((t) => [
      t.id,
      t,
    ]),
  );
  const now = Date.now();
  if (!independence || now - independence.at > INDEPENDENCE_TTL_MS) {
    const next = { at: now, loaded: loadIndependence(documents) };
    independence = next;
    // A failed read is not an answer to keep: the next request tries again.
    next.loaded.catch(() => {
      if (independence === next) independence = undefined;
    });
  }
  const { ctx } = await independence.loaded;

  const byId: Record<string, TermEvidence> = {};
  for (const { doc: c } of candidates) {
    const rows = await verification.postsMentioning(c.rawTerm, POSTS_PER_TERM);
    const posts = rows.map((r): SupportPost => ({
      id: r.id,
      outlet: r.sourceName ?? "",
      text: r.text,
      ...(r.contentHash ? { contentHash: r.contentHash } : {}),
      ...(r.photos?.length ? { photos: r.photos } : {}),
      ...(r.publishedAt ? { publishedAt: r.publishedAt } : {}),
      ...(r.injectionSuspect ? { injectionFlagged: true } : {}),
      ...(r.injectionCleared ? { injectionCleared: true } : {}),
    }));
    const use = termUse(c.rawTerm, c.taxonomy, posts, [...terms.values()], ctx);
    const quote = termQuote(c.rawTerm, posts, use);
    const from = quote && rows.find((r) => r.id === quote.postId);
    byId[c.id] = {
      use,
      ...(quote
        ? {
            quote: {
              ...quote,
              outlet: from?.sourceName ?? "",
              ...(from?.url ? { url: from.url } : {}),
            },
          }
        : {}),
    };
  }
  return {
    byId,
    healing: autonomySwitchEnabled("taxonomy_healing"),
    drain: autonomySwitchEnabled("taxonomy_drain"),
  };
}

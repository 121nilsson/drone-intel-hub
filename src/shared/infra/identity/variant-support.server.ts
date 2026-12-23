import { foldName, type SupportPost } from "@/entities/drone/alias-support";
import { catalogNames } from "@/entities/drone/catalog-names";
import { familyProposals } from "@/entities/drone/family-audit";
import { MIN_RELATION_SOURCES, relationSupport } from "@/entities/drone/relation-support";
import type { VariantSupport } from "@/shared/contracts/variant-support";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { loadIndependence } from "./independence.server";
import { POSTS_PER_RELATION } from "./relation-promotion.server";

/**
 * How many independent sources state each variant the family audit suggests, counted as the relation
 * loop counts them (relation-promotion.server.ts): the same posts, the same reading, the same
 * independence. Read-only; what it finds changes nothing. The loop keeps its count only for a
 * relation it applies, so an open suggestion is counted here.
 */
const MAX_SUGGESTIONS = 60;
const KEEP_MS = 30 * 60_000;

let kept: { at: number; answer: Promise<VariantSupport[] | null> } | undefined;

async function count(): Promise<VariantSupport[] | null> {
  const services = serverServices();
  if (!services.backend.capabilities.sql) return null;
  const documents = await services.backend.documents();
  const drones = new LocalDroneRepository();
  await drones.attach(documents);
  const view = catalogueOf(drones);
  const byId = new Map(view.map((d) => [d.id, d]));
  const open = familyProposals(view)
    .filter((p) => p.kind === "variant_link")
    .slice(0, MAX_SUGGESTIONS);
  if (!open.length) return [];
  const { ctx } = await loadIndependence(documents);
  const out: VariantSupport[] = [];
  for (const p of open) {
    const child = byId.get(p.sourceId)!;
    const parent = byId.get(p.targetId)!;
    const posts = new Map<string, SupportPost>();
    for (const name of catalogNames(child).slice(0, 3))
      for (const r of await services.verification.postsMentioning(name, POSTS_PER_RELATION))
        posts.set(r.id, {
          id: r.id,
          outlet: r.sourceName ?? "",
          text: r.text,
          ...(r.contentHash ? { contentHash: r.contentHash } : {}),
          ...(r.photos?.length ? { photos: r.photos } : {}),
          ...(r.publishedAt ? { publishedAt: r.publishedAt } : {}),
          ...(r.injectionSuspect ? { injectionFlagged: true } : {}),
          ...(r.injectionCleared ? { injectionCleared: true } : {}),
        });
    // Only an entry some of these posts name can be stated as the parent instead: asking the reading
    // about every other entry gives the same answer and holds the server for seconds.
    const texts = [...posts.values()].map((x) => foldName(x.text));
    const others = view.filter(
      (d) =>
        d.id !== child.id &&
        d.id !== parent.id &&
        catalogNames(d).some((n) => texts.some((t) => t.includes(foldName(n)))),
    );
    const s = relationSupport(child, parent, others, [...posts.values()], ctx);
    out.push({
      childId: child.id,
      parentId: parent.id,
      sources: s.sources,
      needed: MIN_RELATION_SOURCES,
      conflictSources: s.conflictSources,
    });
  }
  return out;
}

/** Counted at most twice an hour however many read the page; a failed count is not kept. */
export function variantSupport(now = Date.now()): Promise<VariantSupport[] | null> {
  if (!kept || now - kept.at > KEEP_MS) {
    const answer = count();
    kept = { at: now, answer };
    answer.catch(() => {
      if (kept?.answer === answer) kept = undefined;
    });
  }
  return kept.answer;
}

import type { RawDispatch } from "@/entities/dispatch/types";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import { readingsWithLostFigures } from "./reread-restore";

/**
 * The posts a re-read may have taken figures away from, whole, for `restoreLostFigures`. Read from
 * the archive by id: the sync's own window holds the newest posts, and these are mostly older. A
 * reading from before candidates named their post is found by the URL in its source.
 */
export async function postsWithLostFigures(
  repos: Parameters<typeof readingsWithLostFigures>[0],
  store: Pick<ServerDocumentStore, "loadByIds">,
  verification: Pick<VerificationRepo, "postsForVerification">,
): Promise<RawDispatch[]> {
  const readings = readingsWithLostFigures(repos);
  const ids = new Set(readings.flatMap((c) => (c.dispatchId ? [c.dispatchId] : [])));
  const urls = new Set(
    readings.flatMap((c) => {
      const at = c.dispatchId ? -1 : c.source.lastIndexOf(" · ");
      return at >= 0 ? [c.source.slice(at + 3).trim()] : [];
    }),
  );
  if (urls.size)
    for (const p of await verification.postsForVerification([], [...urls])) ids.add(p.id);
  return ids.size ? (await store.loadByIds("dispatches", [...ids])).map((v) => v.doc) : [];
}

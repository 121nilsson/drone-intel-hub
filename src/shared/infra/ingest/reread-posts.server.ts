import type { RawDispatch } from "@/entities/dispatch/types";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import { readingsWithLostFigures } from "./reread-restore";

/** The readings the last run judged, and on which day. */
let judged = "";

/**
 * The posts a re-read may have taken figures away from, whole, for `restoreLostFigures`. Read from
 * the archive by id: the sync's own window holds the newest posts, and these are mostly older. A
 * reading from before candidates named their post is found by the URL in its source.
 *
 * Most of these figures were dropped for a reason and are refused every time, at about a second of
 * the server's time. So the same readings are judged once a day, which is also when a name the
 * catalogue learned since is seen, and at once when a re-read or a restored figure changes the list.
 */
export async function postsWithLostFigures(
  repos: Parameters<typeof readingsWithLostFigures>[0],
  store: Pick<ServerDocumentStore, "loadByIds">,
  verification: Pick<VerificationRepo, "postsForVerification">,
  day = new Date().toISOString().slice(0, 10),
): Promise<RawDispatch[]> {
  const readings = readingsWithLostFigures(repos);
  const now = [day, ...readings.map((c) => c.id).sort()].join("|");
  if (!readings.length || now === judged) return [];
  const ids = new Set(readings.flatMap((c) => (c.dispatchId ? [c.dispatchId] : [])));
  const urls = new Set(
    readings.flatMap((c) => {
      const at = c.dispatchId ? -1 : c.source.lastIndexOf(" · ");
      return at >= 0 ? [c.source.slice(at + 3).trim()] : [];
    }),
  );
  if (urls.size)
    for (const p of await verification.postsForVerification([], [...urls])) ids.add(p.id);
  const posts = ids.size ? (await store.loadByIds("dispatches", [...ids])).map((v) => v.doc) : [];
  judged = now;
  return posts;
}

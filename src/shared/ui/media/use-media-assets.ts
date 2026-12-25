import { useEffect, useMemo, useState } from "react";
import { MAX_ASSET_LOOKUP, type MediaAsset } from "@/shared/contracts/media-report";
import { fetchMediaAssets } from "@/shared/infra/media/media.functions";

interface Records {
  assets: ReadonlyMap<string, MediaAsset>;
  /** Every id answered for: with a record, without one, or by a failed fetch. */
  answered: ReadonlySet<string>;
}

const EMPTY: Records = { assets: new Map(), answered: new Set() };

/**
 * What is known about the given images, by asset id, and which of them have been
 * answered for. Fetched in chunks, once per id. A failure leaves the map as it is and counts as an
 * answer: the pictures never wait on their readings for good.
 */
export function useMediaRecords(ids: readonly string[]): Records {
  const key = useMemo(() => [...new Set(ids)].sort().join(","), [ids]);
  const [records, setRecords] = useState<Records>(EMPTY);
  const [asked] = useState(() => new Set<string>());

  useEffect(() => {
    const todo = key.split(",").filter((id) => id && !asked.has(id));
    if (todo.length === 0) return;
    for (const id of todo) asked.add(id);
    void (async () => {
      const got: MediaAsset[] = [];
      for (let i = 0; i < todo.length; i += MAX_ASSET_LOOKUP) {
        try {
          got.push(
            ...(await fetchMediaAssets({ data: { ids: todo.slice(i, i + MAX_ASSET_LOOKUP) } })),
          );
        } catch {
          // Readings are an extra: without them the pictures show with the default blur.
        }
      }
      setRecords((prev) => ({
        assets: got.length
          ? new Map([...prev.assets, ...got.map((a) => [a.id, a] as const)])
          : prev.assets,
        answered: new Set([...prev.answered, ...todo]),
      }));
    })();
  }, [key, asked]);

  return records;
}

/** What a model read in the given images, by asset id: the map alone, as it fills. */
export const useMediaAssets = (ids: readonly string[]): ReadonlyMap<string, MediaAsset> =>
  useMediaRecords(ids).assets;

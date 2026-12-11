import { useEffect, useMemo, useState } from "react";
import { MAX_ASSET_LOOKUP, type MediaAsset } from "@/shared/contracts/media-report";
import { fetchMediaAssets } from "@/shared/infra/media/media.functions";

const EMPTY: ReadonlyMap<string, MediaAsset> = new Map();

/**
 * What a model read in the given images, by asset id. Fetched in chunks, once per id. A failure
 * leaves the map as it is: the pictures never wait on their readings.
 */
export function useMediaAssets(ids: readonly string[]): ReadonlyMap<string, MediaAsset> {
  const key = useMemo(() => [...new Set(ids)].sort().join(","), [ids]);
  const [assets, setAssets] = useState<ReadonlyMap<string, MediaAsset>>(EMPTY);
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
      if (got.length > 0)
        setAssets((prev) => new Map([...prev, ...got.map((a) => [a.id, a] as const)]));
    })();
  }, [key, asked]);

  return assets;
}

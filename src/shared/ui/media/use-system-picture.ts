import { useMemo, useState } from "react";
import type { Drone } from "@/entities/drone/types";
import {
  cropsOf,
  entryIds,
  pickPicture,
  type PickedPicture,
  type SystemPicture,
} from "@/entities/media/system-picture";
import { useMediaRecords } from "./use-media-assets";

const NONE: readonly string[] = [];

/**
 * The picture that stands for a system, chosen by what is known about each of its photos. Nothing
 * is chosen before that is known (`ready`), so a card does not show a face and then swap it out.
 * When a later post brings a photo or another copy of one, the choice made before it stays until
 * that is known too. When the records cannot be fetched the newest picture is shown.
 * @param choices the same array while the posts are the same: it is kept as the last known choice
 * @param ask false while the picture is not needed yet
 */
export function useSystemPicture(
  d: Pick<Drone, "id" | "viewOf">,
  choices: readonly SystemPicture[],
  ask = true,
): { picture: PickedPicture | undefined; ready: boolean } {
  const copies = useMemo(() => choices.flatMap((c) => c.copies), [choices]);
  const own = useMediaRecords(ask ? copies : NONE);
  // The records of the copies name their crops, so those are a second question.
  const crops = useMemo(
    () => choices.flatMap((c) => cropsOf(c, own.assets)).filter((id) => !copies.includes(id)),
    [choices, copies, own.assets],
  );
  const cropped = useMediaRecords(ask ? crops : NONE);
  const complete =
    ask &&
    copies.every((id) => own.answered.has(id)) &&
    crops.every((id) => cropped.answered.has(id));

  // The last choices all was known about, for the system shown: a comparison swaps the system.
  const [held, setHeld] = useState<{ id: string; choices: readonly SystemPicture[] }>();
  if (complete && (held?.id !== d.id || held.choices !== choices)) setHeld({ id: d.id, choices });
  const known = complete ? choices : ask && held?.id === d.id ? held.choices : undefined;
  const picture = useMemo(
    () => known && pickPicture(known, new Map([...cropped.assets, ...own.assets]), entryIds(d)),
    [known, own.assets, cropped.assets, d],
  );
  return { picture, ready: !!known };
}

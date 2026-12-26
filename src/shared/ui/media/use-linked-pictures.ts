import { useEffect, useState } from "react";
import type { PictureLink } from "@/entities/media/system-picture";
import { fetchLinkedPictures } from "@/shared/infra/media/media.functions";

const NONE: readonly PictureLink[] = [];

/**
 * The pictures an analyst says show a system, for the cards. Until they are here, and when they
 * cannot be fetched, a card chooses among the pictures of the system's own posts.
 */
export function useLinkedPictures(ask = true): readonly PictureLink[] {
  const [links, setLinks] = useState(NONE);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    fetchLinkedPictures()
      .then((l) => live && setLinks(l))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ask]);
  return links;
}

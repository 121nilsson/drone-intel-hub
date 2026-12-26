import { isLinked, isUnsaid, screenedOut } from "@/entities/media/people-filter";
import type { MediaAsset } from "@/entities/media/types";
import type { ImageView } from "@/shared/contracts/image-library";

/**
 * Whether a picture is in a view, as the server's query has it (`library` in the media repository).
 * The page asks after a thumb, a link or a deletion: a picture that left the view moves the later ones
 * up, so the next page begins that much earlier.
 */
export const IN_VIEW: Record<ImageView, (a: MediaAsset) => boolean> = {
  all: () => true,
  set_aside: screenedOut,
  unsure: (a) => !!a.screen && isUnsaid(a),
  people: (a) => (a.mark ? a.mark.value === "hide" : a.reading?.kind === "people"),
  unread: (a) => !a.reading,
  marked: (a) => !!a.mark,
  linked: isLinked,
};

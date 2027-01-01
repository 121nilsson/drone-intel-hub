import {
  isLinked,
  isUnsaid,
  mistakeOf,
  screenedOut,
  type FilterMistake,
} from "@/entities/media/people-filter";
import { setAsideAsJunk } from "@/entities/media/junk-filter";
import type { ImageView, LibraryImage } from "@/shared/contracts/image-library";

/** What the filter is wrong about; a picture nobody had said anything about has its answer on it. */
export function mistakeIn({ asset, filter }: LibraryImage): FilterMistake | undefined {
  const calledPeople = filter?.people ?? asset.screen?.people;
  return calledPeople === undefined ? undefined : mistakeOf(asset, calledPeople);
}

/**
 * Whether a picture is in a view, as the server's query has it (`library` in the media repository).
 * The page asks after a mark, a link or a deletion: a picture that left the view moves the later ones
 * up, so the next page begins that much earlier.
 */
export const IN_VIEW: Record<ImageView, (i: LibraryImage) => boolean> = {
  all: () => true,
  set_aside: ({ asset }) => screenedOut(asset),
  junk: ({ asset }) => setAsideAsJunk(asset),
  unsure: ({ asset }) => !!asset.screen && isUnsaid(asset),
  missed: (i) => mistakeIn(i) === "missed",
  wrong: (i) => mistakeIn(i) === "wrong",
  people: ({ asset: a }) => (a.mark ? a.mark.value === "hide" : a.reading?.kind === "people"),
  unread: ({ asset }) => !asset.reading,
  marked: ({ asset }) => !!asset.mark,
  linked: ({ asset }) => isLinked(asset),
};

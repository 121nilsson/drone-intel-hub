import { postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import { groupPhotos, groupRecord, isCopy, isNotASighting, resemblanceTo } from "./gallery";
import { placementOf, verdictFor } from "./placement";
import { isEvidence, type DispatchMedia, type ImageKind, type MediaAsset } from "./types";

/** One stored picture in the posts filed under a system. */
interface FiledPicture {
  media: DispatchMedia;
  /** The other entries those posts are filed under. */
  others: ReadonlySet<string>;
}

/**
 * The one picture that stands for a system on its card and in a comparison. The posts say which
 * photos it is chosen from, and the image reader's answer says which of them shows a system: the
 * newest picture alone was often a minister or a press conference (2026-12-25: 17 of 274 cards
 * showed a picture already read as people).
 */
export interface SystemPicture {
  /** The copy the system's own page shows: the largest. Copies can be read differently. */
  media: DispatchMedia;
  /** Who published the newest post that carried the photo and names only this system. */
  sourceName: string;
  /** The stored copies the posts alone show to be this photo: same bytes or same hash. */
  copies: readonly string[];
  /** Every picture of the system's posts, by asset: where a crop of this photo is looked up. */
  filed: ReadonlyMap<string, FiledPicture>;
  linked?: boolean;
}

/** A picture an analyst says shows a system, as `fetchLinkedPictures` lists them. */
export interface PictureLink {
  droneId: string;
  asset: string;
  width: number;
  height: number;
  sourceName: string;
}

/** The picture chosen, with what is known about it whichever copy that is kept on. */
export interface PickedPicture {
  media: DispatchMedia;
  sourceName: string;
  known: MediaAsset | undefined;
  /** An analyst linked it to the system; no post about the system alone carries it. */
  linked?: boolean;
}

/** Where a system's picture comes from, for the note on it. */
export const pictureNote = (p: PickedPicture) =>
  p.linked
    ? `Linked to this system by an analyst${p.sourceName ? `; from a report by ${p.sourceName}` : ""}`
    : `From a report by ${p.sourceName} that names only this system`;

/** Photos looked at per system, newest first. Half the systems have three or fewer. */
export const MAX_PICTURE_CHOICES = 12;

/**
 * The photos of one system, newest first, that a post naming that system and no other carried: a
 * post about several does not say which of them its picture shows. Those posts still count for what
 * is known about a photo, as on the system's own page.
 */
function choicesOf(posts: readonly RawDispatch[], ids: ReadonlySet<string>): SystemPicture[] {
  const byId = new Map(posts.map((p) => [p.id, p]));
  const filed = new Map<string, { media: DispatchMedia; others: Set<string> }>();
  for (const p of posts)
    for (const media of p.media ?? []) {
      if (!isEvidence(media)) continue;
      const picture = filed.get(media.asset!) ?? { media, others: new Set<string>() };
      for (const id of p.droneIds ?? []) if (!ids.has(id)) picture.others.add(id);
      filed.set(media.asset!, picture);
    }
  const found: (SystemPicture & { at: string })[] = [];
  for (const g of groupPhotos(posts)) {
    const own = g.posts
      .flatMap((p) => byId.get(p.dispatchId) ?? [])
      .filter((p) => p.droneIds?.every((id) => ids.has(id)))
      .map((p) => ({ sourceName: p.sourceName, at: postedAt(p) }))
      .sort((a, b) => b.at.localeCompare(a.at))[0];
    if (own) found.push({ ...own, media: filed.get(g.asset)!.media, copies: g.assets, filed });
  }
  return found
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, MAX_PICTURE_CHOICES)
    .map(({ at: _at, ...picture }) => picture);
}

/** The photos to choose from for every system that has one. Posts are filed under shown entries. */
export function picturesBySystem(
  dispatches: readonly RawDispatch[],
): ReadonlyMap<string, readonly SystemPicture[]> {
  const posts = new Map<string, RawDispatch[]>();
  const withOwn = new Set<string>();
  for (const p of dispatches) {
    if (!p.media?.some(isEvidence)) continue;
    const ids = new Set(p.droneIds);
    for (const id of ids) {
      const filed = posts.get(id);
      if (filed) filed.push(p);
      else posts.set(id, [p]);
      if (ids.size === 1) withOwn.add(id);
    }
  }
  return new Map([...withOwn].map((id) => [id, choicesOf(posts.get(id)!, new Set([id]))]));
}

/** The same for one system; an entry's merged ids are all the system. */
export function systemPictures(
  dispatches: readonly RawDispatch[],
  d: Pick<Drone, "id" | "viewOf">,
): readonly SystemPicture[] {
  const ids = entryIds(d);
  return choicesOf(
    dispatches.filter((p) => p.droneIds?.some((id) => ids.has(id))),
    ids,
  );
}

/** A system's photos with the ones an analyst linked to it first. */
export function withLinked(
  choices: readonly SystemPicture[],
  links: readonly PictureLink[],
  ids: ReadonlySet<string>,
): readonly SystemPicture[] {
  const there = new Set(choices.flatMap((c) => c.copies));
  const more = new Map<string, SystemPicture>();
  for (const l of links) {
    if (!ids.has(l.droneId) || there.has(l.asset)) continue;
    const media: DispatchMedia = {
      url: "",
      kind: "photo",
      asset: l.asset,
      width: l.width,
      height: l.height,
    };
    more.set(l.asset, {
      media,
      sourceName: l.sourceName,
      copies: [l.asset],
      filed: new Map([[l.asset, { media, others: new Set<string>() }]]),
      linked: true,
    });
  }
  return more.size ? [...more.values(), ...choices] : choices;
}

/** The same for every system of the catalogue that has a link. */
export function withAllLinked(
  bySystem: ReadonlyMap<string, readonly SystemPicture[]>,
  links: readonly PictureLink[],
  drones: readonly Pick<Drone, "id" | "viewOf">[],
): ReadonlyMap<string, readonly SystemPicture[]> {
  if (!links.length) return bySystem;
  const linked = new Set(links.map((l) => l.droneId));
  const out = new Map(bySystem);
  for (const d of drones) {
    const ids = entryIds(d);
    if (![...ids].some((id) => linked.has(id))) continue;
    out.set(d.id, withLinked(out.get(d.id) ?? [], links, ids));
  }
  return out;
}

/** An entry and the entries merged into it. */
export const entryIds = (d: Pick<Drone, "id" | "viewOf">): ReadonlySet<string> =>
  new Set([d.id, ...(d.viewOf ?? [])]);

const SHOWS_A_SYSTEM: readonly ImageKind[] = ["system_photo", "launch_or_flight", "render"];

/** The crops of a photo among the system's pictures: known from the records, not from the posts. */
export const cropsOf = (
  { copies, filed }: SystemPicture,
  assets: ReadonlyMap<string, MediaAsset>,
): string[] => [
  ...new Set(
    copies.flatMap((id) =>
      (assets.get(id)?.copies ?? []).filter(
        (crop) => filed.has(crop) && !copies.includes(crop) && isCopy(id, crop, assets),
      ),
    ),
  ),
];

const area = (m: DispatchMedia) => (m.width ?? 0) * (m.height ?? 0);

/** A photo with its crops, as the system's own page groups them: the largest copy is shown. */
function wholePhoto(picture: SystemPicture, assets: ReadonlyMap<string, MediaAsset>) {
  const copies = [...picture.copies, ...cropsOf(picture, assets)];
  const all = copies.flatMap((id) => picture.filed.get(id) ?? []);
  const media = all.reduce(
    (best, x) => (area(x.media) > area(best) ? x.media : best),
    picture.media,
  );
  return {
    media,
    others: new Set(all.flatMap((x) => [...x.others])),
    record: groupRecord({ asset: media.asset!, assets: copies }, assets),
  };
}

/** How well a photo stands for the system; undefined when it does not belong on its page. */
function standing(
  photo: MediaAsset | undefined,
  others: ReadonlySet<string>,
  ids: ReadonlySet<string>,
): number | undefined {
  const filing = { others, only: true, headline: false };
  if (photo?.removed || placementOf(photo, ids, filing).setAside) return undefined;
  if (verdictFor(photo, ids)?.verdict === "fits") return 5;
  if (resemblanceTo(photo, ids)) return 4;
  const reading = photo?.reading;
  if (reading && SHOWS_A_SYSTEM.includes(reading.kind))
    // One reader naming another entry does not set a photo aside; it only breaks a tie.
    return reading.resembles && !reading.resembles.withdrawn ? 2 : 3;
  // A screenshot, a map or a headline card stands behind a picture nobody has read yet.
  return isNotASighting(photo) ? 0 : 1;
}

/**
 * The picture to show: the one that stands best for the system, the newest among equals, or none
 * when every photo was removed or set aside. What is set aside is decided by the rule the system's
 * own page uses (placement.ts), on the same photo with all its copies.
 * @param choices newest first
 * @param assets the records of every copy, and of the crops those records name (`cropsOf`)
 */
export function pickPicture(
  choices: readonly SystemPicture[],
  assets: ReadonlyMap<string, MediaAsset>,
  ids: ReadonlySet<string>,
): PickedPicture | undefined {
  let best: { picture: PickedPicture; at: number } | undefined;
  for (const choice of choices) {
    const { media, others, record } = wholePhoto(choice, assets);
    const at = standing(record, others, ids);
    if (at !== undefined && at > (best?.at ?? -1))
      best = {
        picture: {
          media,
          sourceName: choice.sourceName,
          known: record,
          ...(choice.linked ? { linked: true } : {}),
        },
        at,
      };
  }
  return best?.picture;
}

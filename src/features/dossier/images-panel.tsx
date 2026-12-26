import { Images } from "lucide-react";
import { useMemo, useState } from "react";
import { groupMembers, retiredInForce } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import {
  groupPhotos,
  groupRecord,
  isNotASighting,
  resemblanceOnly,
  resemblanceTo,
  thumbCopies,
  thumbHolder,
  type PhotoGroup,
} from "@/entities/media/gallery";
import { filingOf, placementOf, type Filing } from "@/entities/media/placement";
import {
  isEvidence,
  type DispatchMedia,
  type ImageVerdict,
  type MediaAsset,
} from "@/entities/media/types";
import { useDispatches, useServices } from "@/shared/infra/use-services";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import {
  ImageBlurToggle,
  MediaLightbox,
  Thumb,
  useImageBlur,
  useMediaAssets,
  usePicturePosts,
  useResemblances,
  type LightboxItem,
} from "@/shared/ui/media";
import { Eyebrow, Panel } from "@/shared/ui/primitives";
import { ImageVerdictButtons } from "./image-verdict";
import { useRemovedImages } from "./use-removed-images";
import { SectionLink } from "./dossier-navigation";

/**
 * The pictures posts about this system carried, one tile per photograph however many outlets
 * reposted it. Where a model has read a picture as a render or a graphic it is listed apart, so a
 * manufacturer's render is never presented as a sighting; a picture nobody has read is listed with
 * the photographs and no claim about what it is. A last section lists pictures a model says
 * resemble this system that no post about it carries: unconfirmed, and never a sighting.
 *
 * A post is filed under every system it names, so its pictures reach each of them. Pictures the
 * reader places elsewhere (people, or another system the post is about) are set aside in a closed
 * row with the reason, and pictures of posts that only mention this system in another
 * (entities/media/placement.ts). The thumbs under each picture are optional:
 * they override that placement on this page only.
 */
const UNLINKED_SOURCE = "A post not linked to this system";
const OLDER_FAILED = "Images from earlier posts could not be loaded. Reload the page to try again.";

interface Aside {
  asset: string;
  /** Where the thumb is kept: the group's first copy, or the picture itself. */
  thumbOn: string;
  /** Every copy that holds one for this entry. */
  thumbCopies?: readonly string[];
  item: LightboxItem;
  why: string;
}

/** `preview` is the one main picture for the page's header; the panel itself holds them all. */
export function ImagesPanel({ drone, preview = false }: { drone: Drone; preview?: boolean }) {
  const svc = useServices();
  const dispatches = useDispatches();
  const [blur] = useImageBlur();
  // A merged entry answers to several ids; posts were filed under whichever one named the system.
  const { ids, names, inCatalogue } = useMemo(() => {
    const catalog = svc.drones.list();
    const members = [drone, ...groupMembers(drone.id, catalog)];
    const live = new Set(catalog.filter((d) => !retiredInForce(d)).map((d) => d.id));
    return {
      inCatalogue: (id: string) => live.has(id),
      ids: new Set(members.map((d) => d.id)),
      names: [
        ...new Set(members.flatMap((d) => [d.name, d.cyrillic ?? "", ...(d.aliases ?? [])])),
      ].filter(Boolean),
    };
  }, [svc, drone]);
  const { hidden, onRemoved } = useRemovedImages();
  const archive = usePicturePosts(useMemo(() => [...ids], [ids]));
  const posts = useMemo(() => {
    // A post the browser holds is shown from its own copy, as on the rest of the page.
    const held = new Set(dispatches.map((d) => d.id));
    const linked = [...dispatches, ...archive.posts.filter((d) => !held.has(d.id))].filter((d) =>
      d.droneIds?.some((id) => ids.has(id)),
    );
    return hidden.size
      ? linked.map((d) => ({
          ...d,
          media: (d.media ?? []).filter((m) => !m.asset || !hidden.has(m.asset)),
        }))
      : linked;
  }, [dispatches, archive.posts, ids, hidden]);
  const byPost = useMemo(() => new Map(posts.map((d) => [d.id, d])), [posts]);
  // Every copy's record, not only the shown one's: they say which pictures are crops of one photo.
  const own = useMediaAssets(
    useMemo(
      () => posts.flatMap((d) => (d.media ?? []).filter(isEvidence).map((m) => m.asset!)),
      [posts],
    ),
  );
  const groups = useMemo(() => groupPhotos(posts, own), [posts, own]);
  const found = useResemblances(useMemo(() => (preview ? [] : [...ids]), [ids, preview]));
  // Thumbs given on this page since it loaded, laid over the records fetched with the pictures.
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, Record<string, ImageVerdict>>>(
    new Map(),
  );
  const onThumb = (asset: string, verdicts: Record<string, ImageVerdict>) =>
    setThumbs((t) => new Map(t).set(asset, verdicts));
  const resembling = useMemo(
    () => resemblanceOnly(found, new Set(groups.flatMap((g) => g.assets)), ids),
    [found, groups, ids],
  );
  const records = useMemo(() => {
    const all = new Map<string, MediaAsset>([...own, ...resembling.map((a) => [a.id, a] as const)]);
    for (const [id, verdicts] of thumbs) {
      const a = all.get(id);
      if (a) all.set(id, { ...a, verdicts });
    }
    return all;
  }, [own, resembling, thumbs]);
  // The same records, with what any copy of a photo is known by on the copy its tile shows.
  const assets = useMemo(() => {
    const all = new Map(records);
    for (const g of groups) {
      const r = groupRecord(g, records);
      if (r) all.set(g.asset, r);
    }
    return all;
  }, [records, groups]);
  const [open, setOpen] = useState<number | null>(null);
  const [asideOpen, setAsideOpen] = useState(false);
  const [mentionedOpen, setMentionedOpen] = useState(false);

  // The image record of the copy each group shows, from the post that carried it.
  const itemOf = (g: PhotoGroup): LightboxItem | undefined => {
    const d = byPost.get(g.shownIn.dispatchId);
    const media = d?.media?.find((m: DispatchMedia) => m.asset === g.asset && isEvidence(m));
    return d && media
      ? { media, dispatchId: d.id, sourceName: d.sourceName, at: g.shownIn.at, postUrl: d.url }
      : undefined;
  };
  const filings = useMemo(
    () =>
      new Map<string, Filing>(
        groups.map((g) => [
          g.key,
          filingOf(
            g.posts.flatMap((p) => byPost.get(p.dispatchId) ?? []),
            ids,
            names,
            inCatalogue,
          ),
        ]),
      ),
    [groups, byPost, ids, names, inCatalogue],
  );
  const extraItem = (a: MediaAsset): LightboxItem => ({
    media: { url: "", kind: "photo", asset: a.id, width: a.width, height: a.height },
    dispatchId: a.firstDispatchId,
    sourceName: UNLINKED_SOURCE,
    at: a.storedAt,
    postUrl: undefined,
  });

  const visible = groups.filter((g) => !hidden.has(g.asset));
  const aside: Aside[] = [];
  const mentioned: Aside[] = [];
  const kept: PhotoGroup[] = [];
  for (const g of visible) {
    const p = placementOf(assets.get(g.asset), ids, filings.get(g.key));
    const item = p.setAside ? itemOf(g) : undefined;
    if (p.setAside && item)
      (p.by === "post" ? mentioned : aside).push({
        asset: g.asset,
        thumbOn: thumbHolder(g, drone.id, records),
        thumbCopies: thumbCopies(g, drone.id, records),
        item,
        why: p.why,
      });
    else kept.push(g);
  }
  const extra: MediaAsset[] = [];
  for (const a of resembling.filter((x) => !hidden.has(x.id))) {
    const p = placementOf(assets.get(a.id) ?? a, ids);
    if (p.setAside) aside.push({ asset: a.id, thumbOn: a.id, item: extraItem(a), why: p.why });
    else extra.push(a);
  }

  // The section list links here, so the panel is always present and says when it is empty.
  if (preview && !kept.length) return null;
  if (kept.length === 0 && extra.length === 0 && aside.length === 0 && mentioned.length === 0)
    return (
      <Panel id="images" icon={Images} title="Images" className="lg:col-span-2">
        <p className="text-sm text-muted-foreground">
          {archive.state === "loading"
            ? "Loading images from earlier posts."
            : archive.state === "failed"
              ? OLDER_FAILED
              : "No stored image from a post about this system. Images are kept from posts collected after image collection was turned on."}
        </p>
      </Panel>
    );
  const graphics = kept.filter((g) => isNotASighting(assets.get(g.asset)));
  const photographs = kept.filter((g) => !graphics.includes(g));
  const ordered = [...photographs, ...graphics];
  const items = [
    ...ordered.map(itemOf).filter((x): x is LightboxItem => !!x),
    ...extra.map(extraItem),
    // Pictures in a closed row join the viewer's sequence only while it is open, so paging
    // through this system's pictures never walks into them.
    ...(mentionedOpen ? mentioned.map((x) => x.item) : []),
    ...(asideOpen ? aside.map((x) => x.item) : []),
  ];
  // Items are rebuilt each render, so a picture's place is found by its asset.
  const openAsset = (asset: string) => setOpen(items.findIndex((x) => x.media.asset === asset));

  const thumbsFor = (thumbOn: string, copies?: readonly string[]) =>
    !preview && (
      <ImageVerdictButtons
        asset={thumbOn}
        copies={copies ?? []}
        droneId={drone.id}
        current={records.get(thumbOn)?.verdicts?.[drone.id]?.verdict}
        onChange={onThumb}
      />
    );

  const section = (label: string | null, list: PhotoGroup[]) =>
    list.length > 0 && (
      <div className="space-y-2">
        {label && <Eyebrow>{label}</Eyebrow>}
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {list.map((g) => {
            const item = itemOf(g);
            if (!item) return null;
            return (
              <li key={g.key} className="min-w-0 space-y-1">
                <Thumb
                  m={item.media}
                  sourceName={item.sourceName}
                  blur={blur}
                  asset={assets.get(g.asset)}
                  size="aspect-square w-full"
                  onOpen={() => openAsset(g.asset)}
                />
                <div className={captionClass}>
                  <p className="min-w-0 text-xs text-muted-foreground">
                    First seen here {g.firstSeen.at.slice(0, 10)} · {g.firstSeen.sourceName}
                  </p>
                  {thumbsFor(thumbHolder(g, drone.id, records), thumbCopies(g, drone.id, records))}
                </div>
                <p className="font-mono text-2xs text-muted-foreground">
                  {g.outlets} {g.outlets === 1 ? "outlet" : "outlets"}
                  {g.assets.length > 1 && ` · ${g.assets.length} versions`}
                </p>
                <ResemblanceNote asset={assets.get(g.asset)} ids={ids} />
              </li>
            );
          })}
        </ul>
      </div>
    );

  const closedRow = (
    title: string,
    description: string,
    list: readonly Aside[],
    isOpen: boolean,
    onOpenChange: (open: boolean) => void,
  ) =>
    list.length > 0 && (
      <DisclosureRow
        as="div"
        title={title}
        count={list.length}
        description={description}
        open={isOpen}
        onToggle={() => onOpenChange(!isOpen)}
      >
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {list.map((x) => (
            <li key={x.asset} className="min-w-0 space-y-1">
              <Thumb
                m={x.item.media}
                sourceName={x.item.sourceName}
                blur={blur}
                asset={assets.get(x.asset)}
                size="aspect-square w-full"
                onOpen={() => openAsset(x.asset)}
              />
              <div className={captionClass}>
                <p className="min-w-0 text-xs text-muted-foreground">{x.why}</p>
                {thumbsFor(x.thumbOn, x.thumbCopies)}
              </div>
            </li>
          ))}
        </ul>
      </DisclosureRow>
    );

  // The page's one main picture: the newest photograph a model says shows this system, else the newest.
  const featured = photographs.find((g) => resemblanceTo(assets.get(g.asset), ids)) ?? ordered[0];
  const featureItem = featured && itemOf(featured);
  const viewer = open !== null && open >= 0 && (
    <MediaLightbox
      items={items}
      index={open}
      onClose={() => setOpen(null)}
      assets={assets}
      groups={groups}
      blur={blur}
      onRemoved={onRemoved}
    />
  );
  if (preview) {
    if (!featureItem) return null;
    return (
      <div className="flex w-20 shrink-0 flex-col gap-1 sm:w-36">
        <Thumb
          m={featureItem.media}
          sourceName={featureItem.sourceName}
          blur={blur}
          asset={assets.get(featured.asset)}
          size="block w-full aspect-square bg-background sm:aspect-[4/3]"
          label={graphics.includes(featured) ? "Render or graphic" : undefined}
          onOpen={() => openAsset(featured.asset)}
        />
        <SectionLink id="images">
          {ordered.length} image{ordered.length === 1 ? "" : "s"}
        </SectionLink>
        {viewer}
      </div>
    );
  }
  return (
    <Panel
      id="images"
      icon={Images}
      title="Images"
      className="lg:col-span-2"
      right={<ImageBlurToggle />}
    >
      <div className="space-y-4">
        {archive.state === "failed" && (
          <p className="text-sm text-muted-foreground">{OLDER_FAILED}</p>
        )}
        {section(graphics.length > 0 ? "Photographs" : null, photographs)}
        {section("Renders and graphics", graphics)}
        {extra.length > 0 && (
          <div className="space-y-2">
            <Eyebrow>A model says these resemble this system · unconfirmed</Eyebrow>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {extra.map((a) => {
                const item = extraItem(a);
                return (
                  <li key={a.id} className="min-w-0 space-y-1">
                    <Thumb
                      m={item.media}
                      sourceName={item.sourceName}
                      blur={blur}
                      asset={a}
                      size="aspect-square w-full"
                      onOpen={() => openAsset(a.id)}
                    />
                    <div className={captionClass}>
                      <ResemblanceNote asset={a} ids={ids} reason />
                      {thumbsFor(a.id)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {closedRow(
          "From posts that mention this system",
          "The post names this system among others, and nothing says the picture shows it. A thumb up moves one to the pictures above.",
          mentioned,
          mentionedOpen,
          setMentionedOpen,
        )}
        {closedRow(
          "Set aside: not pictures of this system",
          "Pictures a model takes for people or for another system, or that an analyst marked. Nothing is deleted; a thumb up brings one back.",
          aside,
          asideOpen,
          setAsideOpen,
        )}
      </div>
      {viewer}
    </Panel>
  );
}

/** A caption and its thumbs: beside each other, or the thumbs under it where a tile is narrow. */
const captionClass = "flex flex-col items-start gap-1 sm:flex-row sm:justify-between sm:gap-2";

/** One line under a picture: a model says it resembles this system, and whether a second reader agreed. */
function ResemblanceNote({
  asset,
  ids,
  reason = false,
}: {
  asset: MediaAsset | undefined;
  ids: ReadonlySet<string>;
  reason?: boolean;
}) {
  const r = resemblanceTo(asset, ids);
  if (!r) return null;
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      {!reason && <p>A model says this resembles this system · unconfirmed</p>}
      {reason && r.why && <p>{r.why}</p>}
      {r.reviewed?.agrees && <p>Second reader agrees</p>}
    </div>
  );
}

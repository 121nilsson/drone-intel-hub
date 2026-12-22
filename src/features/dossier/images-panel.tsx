import { Images } from "lucide-react";
import { useMemo, useState } from "react";
import { groupMembers } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import {
  groupPhotos,
  isNotASighting,
  resemblanceOnly,
  resemblanceTo,
  type PhotoGroup,
} from "@/entities/media/gallery";
import { placementOf } from "@/entities/media/placement";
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
 * row with the reason (entities/media/placement.ts). The thumbs under each picture are optional:
 * they override that placement on this page only.
 */
const UNLINKED_SOURCE = "A post not linked to this system";
const NONE: ReadonlySet<string> = new Set();

interface Aside {
  asset: string;
  /** Where the thumb is kept: the group's first copy, or the picture itself. */
  thumbOn: string;
  item: LightboxItem;
  why: string;
}

export function ImagesPanel({ drone, preview = false }: { drone: Drone; preview?: boolean }) {
  const svc = useServices();
  const dispatches = useDispatches();
  const [blur] = useImageBlur();
  // A merged entry answers to several ids; posts were filed under whichever one named the system.
  const ids = useMemo(
    () => new Set([drone.id, ...groupMembers(drone.id, svc.drones.list()).map((d) => d.id)]),
    [svc, drone.id],
  );
  const { hidden, onRemoved } = useRemovedImages();
  const posts = useMemo(() => {
    const linked = dispatches.filter((d) => d.droneIds?.some((id) => ids.has(id)));
    return hidden.size
      ? linked.map((d) => ({
          ...d,
          media: (d.media ?? []).filter((m) => !m.asset || !hidden.has(m.asset)),
        }))
      : linked;
  }, [dispatches, ids, hidden]);
  const byPost = useMemo(() => new Map(posts.map((d) => [d.id, d])), [posts]);
  const groups = useMemo(() => groupPhotos(posts), [posts]);
  const found = useResemblances(useMemo(() => (preview ? [] : [...ids]), [ids, preview]));
  // The first copy is fetched too: the thumb is kept on it, because a larger copy arriving later
  // replaces the copy shown but never the first one.
  const own = useMediaAssets(groups.flatMap((g) => [g.asset, g.key]));
  // Thumbs given on this page since it loaded, laid over the records fetched with the pictures.
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, Record<string, ImageVerdict>>>(
    new Map(),
  );
  const onThumb = (asset: string, verdicts: Record<string, ImageVerdict>) =>
    setThumbs((t) => new Map(t).set(asset, verdicts));
  const resembling = useMemo(
    () => resemblanceOnly(found, new Set(groups.map((g) => g.asset)), ids),
    [found, groups, ids],
  );
  const assets = useMemo(() => {
    const all = new Map<string, MediaAsset>([...own, ...resembling.map((a) => [a.id, a] as const)]);
    for (const [id, verdicts] of thumbs) {
      const a = all.get(id);
      if (a) all.set(id, { ...a, verdicts });
    }
    return all;
  }, [own, resembling, thumbs]);
  const [open, setOpen] = useState<number | null>(null);
  const [asideOpen, setAsideOpen] = useState(false);
  const [selected, setSelected] = useState<string>();

  // The image record of the copy each group shows, from the post that carried it.
  const itemOf = (g: PhotoGroup): LightboxItem | undefined => {
    const d = byPost.get(g.shownIn.dispatchId);
    const media = d?.media?.find((m: DispatchMedia) => m.asset === g.asset && isEvidence(m));
    return d && media
      ? { media, dispatchId: d.id, sourceName: d.sourceName, at: g.shownIn.at, postUrl: d.url }
      : undefined;
  };
  // The other entries the posts that carried a picture are filed under.
  const filedWith = (g: PhotoGroup): ReadonlySet<string> => {
    const out = new Set<string>();
    for (const p of g.posts)
      for (const id of byPost.get(p.dispatchId)?.droneIds ?? []) if (!ids.has(id)) out.add(id);
    return out;
  };
  // What is known about a group's picture: the copy shown, with the thumbs kept on its first copy.
  const placedAsset = (g: PhotoGroup): MediaAsset | undefined => {
    const shown = assets.get(g.asset);
    const first = g.key === g.asset ? undefined : assets.get(g.key)?.verdicts;
    return shown && first ? { ...shown, verdicts: { ...shown.verdicts, ...first } } : shown;
  };
  const extraItem = (a: MediaAsset): LightboxItem => ({
    media: { url: "", kind: "photo", asset: a.id, width: a.width, height: a.height },
    dispatchId: a.firstDispatchId,
    sourceName: UNLINKED_SOURCE,
    at: a.storedAt,
    postUrl: undefined,
  });

  const visible = groups.filter((g) => !hidden.has(g.asset));
  const aside: Aside[] = [];
  const kept: PhotoGroup[] = [];
  for (const g of visible) {
    const p = placementOf(placedAsset(g), ids, filedWith(g));
    const item = p.setAside ? itemOf(g) : undefined;
    if (p.setAside && item) aside.push({ asset: g.asset, thumbOn: g.key, item, why: p.why });
    else kept.push(g);
  }
  const extra: MediaAsset[] = [];
  for (const a of resembling.filter((x) => !hidden.has(x.id))) {
    const p = placementOf(assets.get(a.id) ?? a, ids, NONE);
    if (p.setAside) aside.push({ asset: a.id, thumbOn: a.id, item: extraItem(a), why: p.why });
    else extra.push(a);
  }

  // The section list links here, so the panel is always present and says when it is empty.
  if (preview && !kept.length) return null;
  if (kept.length === 0 && extra.length === 0 && aside.length === 0)
    return (
      <Panel id="images" icon={Images} title="Images" className="lg:col-span-2">
        <p className="text-sm text-muted-foreground">
          No stored image from a post about this system. Images are kept from posts collected after
          image collection was turned on.
        </p>
      </Panel>
    );
  const graphics = kept.filter((g) => isNotASighting(assets.get(g.asset)));
  const photographs = kept.filter((g) => !graphics.includes(g));
  const ordered = [...photographs, ...graphics];
  const items = [
    ...ordered.map(itemOf).filter((x): x is LightboxItem => !!x),
    ...extra.map(extraItem),
    // Set-aside pictures join the viewer's sequence only while their row is open, so paging
    // through this system's pictures never walks into them.
    ...(asideOpen ? aside.map((x) => x.item) : []),
  ];
  // Items are rebuilt each render, so a picture's place is found by its asset.
  const openAsset = (asset: string) => setOpen(items.findIndex((x) => x.media.asset === asset));

  const thumbsFor = (thumbOn: string) =>
    !preview && (
      <ImageVerdictButtons
        asset={thumbOn}
        droneId={drone.id}
        current={assets.get(thumbOn)?.verdicts?.[drone.id]?.verdict}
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
                  {thumbsFor(g.key)}
                </div>
                <p className="font-mono text-2xs text-muted-foreground">
                  {g.outlets} {g.outlets === 1 ? "outlet" : "outlets"}
                  {g.versions > 1 && ` · ${g.versions} versions`}
                </p>
                <ResemblanceNote asset={assets.get(g.asset)} ids={ids} />
              </li>
            );
          })}
        </ul>
      </div>
    );

  const featured = ordered.find((g) => g.asset === selected) ?? ordered[0];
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
  if (preview && featured && featureItem) {
    return (
      <Panel
        icon={Images}
        title="Images"
        right={
          <div className="flex items-center gap-3">
            <SectionLink id="images">View all ({ordered.length})</SectionLink>
            <ImageBlurToggle />
          </div>
        }
      >
        <Thumb
          key={featured.asset}
          m={featureItem.media}
          sourceName={featureItem.sourceName}
          blur={blur}
          asset={assets.get(featured.asset)}
          size="block w-full aspect-[2/1] [&_img]:object-contain bg-background"
          label={graphics.includes(featured) ? "Render or graphic" : undefined}
          onOpen={() => openAsset(featured.asset)}
        />
        {ordered.length > 1 && (
          <div className="mt-2 grid grid-cols-3 gap-2">
            {ordered.slice(0, 3).map((g) => {
              const item = itemOf(g);
              return (
                item && (
                  <Thumb
                    key={g.asset}
                    m={item.media}
                    sourceName={item.sourceName}
                    blur={blur}
                    asset={assets.get(g.asset)}
                    size={"block w-full aspect-[2/1] " + (featured === g ? "border-primary" : "")}
                    label={graphics.includes(g) ? "Graphic" : undefined}
                    onOpen={() => setSelected(g.asset)}
                  />
                )
              );
            })}
          </div>
        )}
        <p className="mt-2 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
          First seen here {featured.firstSeen.sourceName} · {featured.firstSeen.at.slice(0, 10)} ·{" "}
          {featured.outlets} outlet{featured.outlets === 1 ? "" : "s"} · {featured.versions} version
          {featured.versions === 1 ? "" : "s"}
        </p>
        <ResemblanceNote asset={assets.get(featured.asset)} ids={ids} />
        {viewer}
      </Panel>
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
        {aside.length > 0 && (
          <DisclosureRow
            as="div"
            title="Set aside: not pictures of this system"
            count={aside.length}
            description="Pictures a model reads as people or as another system, or that an analyst marked. Nothing is deleted; a thumb up brings one back."
            open={asideOpen}
            onToggle={() => setAsideOpen((o) => !o)}
          >
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {aside.map((x) => (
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
                    {thumbsFor(x.thumbOn)}
                  </div>
                </li>
              ))}
            </ul>
          </DisclosureRow>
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

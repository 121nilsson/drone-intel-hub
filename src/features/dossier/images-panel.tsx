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
import { isEvidence, type DispatchMedia, type MediaAsset } from "@/entities/media/types";
import { useDispatches, useServices } from "@/shared/infra/use-services";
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

/**
 * The pictures posts about this system carried, one tile per photograph however many outlets
 * reposted it. Where a model has read a picture as a render or a graphic it is listed apart, so a
 * manufacturer's render is never presented as a sighting; a picture nobody has read is listed with
 * the photographs and no claim about what it is. A last section lists pictures a model says
 * resemble this system that no post about it carries: unconfirmed, and never a sighting.
 */
const UNLINKED_SOURCE = "A post not linked to this system";
export function ImagesPanel({ drone }: { drone: Drone }) {
  const svc = useServices();
  const dispatches = useDispatches();
  const [blur] = useImageBlur();
  // A merged entry answers to several ids; posts were filed under whichever one named the system.
  const ids = useMemo(
    () => new Set([drone.id, ...groupMembers(drone.id, svc.drones.list()).map((d) => d.id)]),
    [svc, drone.id],
  );
  const posts = useMemo(
    () => dispatches.filter((d) => d.droneIds?.some((id) => ids.has(id))),
    [dispatches, ids],
  );
  const groups = useMemo(() => groupPhotos(posts), [posts]);
  const found = useResemblances(useMemo(() => [...ids], [ids]));
  const own = useMediaAssets(groups.map((g) => g.asset));
  const resembling = useMemo(
    () => resemblanceOnly(found, new Set(groups.map((g) => g.asset)), ids),
    [found, groups, ids],
  );
  const assets = useMemo(
    () => new Map<string, MediaAsset>([...own, ...resembling.map((a) => [a.id, a] as const)]),
    [own, resembling],
  );
  const [open, setOpen] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  // The image record of the copy each group shows, from the post that carried it.
  const itemOf = useMemo(() => {
    const byPost = new Map(posts.map((d) => [d.id, d]));
    return (g: PhotoGroup): LightboxItem | undefined => {
      const d = byPost.get(g.shownIn.dispatchId);
      const media = d?.media?.find((m: DispatchMedia) => m.asset === g.asset && isEvidence(m));
      return d && media
        ? {
            media,
            dispatchId: d.id,
            sourceName: d.sourceName,
            at: g.shownIn.at,
            postUrl: d.url,
          }
        : undefined;
    };
  }, [posts]);

  const visible = groups.filter((g) => !hidden.has(g.asset));
  const extra = resembling.filter((a) => !hidden.has(a.id));
  // The section list links here, so the panel is always present and says when it is empty.
  if (visible.length === 0 && extra.length === 0)
    return (
      <Panel id="images" title="Images" className="scroll-mt-28 lg:col-span-2">
        <p className="text-sm text-muted-foreground">
          No stored image from a post about this system. Images are kept from posts collected after
          image collection was turned on.
        </p>
      </Panel>
    );
  const graphics = visible.filter((g) => isNotASighting(assets.get(g.asset)));
  const photographs = visible.filter((g) => !graphics.includes(g));
  const ordered = [...photographs, ...graphics];
  const grouped = ordered.map(itemOf).filter((x): x is LightboxItem => !!x);
  const extraItems: LightboxItem[] = extra.map((a) => ({
    media: { url: "", kind: "photo", asset: a.id, width: a.width, height: a.height },
    dispatchId: a.firstDispatchId,
    sourceName: UNLINKED_SOURCE,
    at: a.storedAt,
    postUrl: undefined,
  }));
  const items = [...grouped, ...extraItems];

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
                  // `itemOf` builds a new object each call, so the place is found by the asset.
                  onOpen={() => setOpen(items.findIndex((x) => x.media.asset === g.asset))}
                />
                <p className="text-xs text-muted-foreground">
                  First seen here {g.firstSeen.at.slice(0, 10)} · {g.firstSeen.sourceName}
                </p>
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

  return (
    <Panel
      id="images"
      title="Images"
      className="scroll-mt-28 lg:col-span-2"
      right={<ImageBlurToggle />}
    >
      <div className="space-y-4">
        {section(graphics.length > 0 ? "Photographs" : null, photographs)}
        {section("Renders and graphics", graphics)}
        {extraItems.length > 0 && (
          <div className="space-y-2">
            <Eyebrow>A model says these resemble this system · unconfirmed</Eyebrow>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {extraItems.map((item, n) => {
                const a = extra[n]!;
                return (
                  <li key={a.id} className="min-w-0 space-y-1">
                    <Thumb
                      m={item.media}
                      sourceName={item.sourceName}
                      blur={blur}
                      asset={a}
                      size="aspect-square w-full"
                      onOpen={() => setOpen(grouped.length + n)}
                    />
                    <ResemblanceNote asset={a} ids={ids} reason />
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      {open !== null && (
        <MediaLightbox
          items={items}
          index={open}
          onClose={() => setOpen(null)}
          assets={assets}
          groups={groups}
          blur={blur}
          onRemoved={(asset) => setHidden((h) => new Set([...h, asset]))}
        />
      )}
    </Panel>
  );
}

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

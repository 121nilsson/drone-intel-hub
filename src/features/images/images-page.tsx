import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canonicalId, groupMembers } from "@/entities/drone/identity-group";
import { mediaOf } from "@/entities/media/gallery";
import type { MediaAsset } from "@/entities/media/types";
import {
  IMAGE_PAGE,
  IMAGE_VIEWS,
  type ImagePage as Page,
  type ImageView,
} from "@/shared/contracts/image-library";
import { MAX_RESEMBLING_IDS } from "@/shared/contracts/media-report";
import { fetchImagePage } from "@/shared/infra/media/media.functions";
import { useAttached, useDrones, useServices, useSystemNames } from "@/shared/infra/use-services";
import { FilterChip } from "@/shared/ui/filters";
import { ImageBlurToggle, MediaLightbox, useImageBlur } from "@/shared/ui/media";
import { Btn, EmptyState, Loading, PageTitle, Panel, Segmented } from "@/shared/ui/primitives";
import { SystemPicker } from "@/shared/ui/system-picker";
import { FilterCharts } from "./filter-charts";
import { FilterReport } from "./filter-report";
import { IN_VIEW } from "./in-view";
import { ImageTile } from "./image-tile";
import type { ImagesSearch } from "./search";

const VIEW_LABEL: Record<ImageView, string> = {
  all: "All",
  set_aside: "Set aside by the filter",
  junk: "Likely not relevant",
  unsure: "Filter least sure",
  missed: "Missed by the filter",
  wrong: "Wrongly called people",
  people: "Read as people",
  unread: "Not read yet",
  marked: "Marked by you",
  linked: "Linked to a system",
};
const VIEW_HINT: Record<ImageView, string> = {
  all: "Every stored picture, newest first.",
  set_aside:
    "Pictures the people filter takes for pictures of people. They are listed apart on the systems' pages and read last. The right ones need nothing from you. The ones it was least sure of come first: mark a wrong one, best as a system when it shows one, since that teaches the filter.",
  junk: "Pictures the junk filter takes for ones you would hide, learned from your marks. They are listed apart on the systems' pages. The ones it was least sure of come first: mark a wrong one as a system and it is back at once.",
  unsure:
    "Pictures nobody has read, the ones nearest the filter's limit first. Saying system or people here teaches the next version the most.",
  missed:
    "Pictures of people that the version of the filter in use would let through, the most clearly wrong first. A mark here teaches the next version, and settles it where the reader is the one who is wrong. A control picture is never learned from; its answer is what the next version is scored against, so mark one only when that answer is wrong.",
  wrong:
    "Pictures of something else that the version of the filter in use would set aside, the most clearly wrong first; people with a system in the picture count too. An answer from the reader or from you already keeps them where they belong, so this shows what it would do to the next one like them.",
  people:
    "Pictures you marked as people, and those a model read as people that you have not marked.",
  unread: "Pictures no model has read yet, newest first.",
  marked: "Pictures you marked as a system, people or not relevant.",
  linked: "Pictures you said show a system. They are on that system's page and can be its card.",
};

/** The page with other pictures, and what each view holds now by the change among them. */
function withImages(page: Page, images: Page["images"]): Page {
  const held = (v: ImageView, list: Page["images"]) => list.filter(IN_VIEW[v]).length;
  const counts = { ...page.counts };
  for (const v of IMAGE_VIEWS) counts[v] += held(v, images) - held(v, page.images);
  return { ...page, images, counts };
}

/** Copies that were changed too and are on another page. */
const notOn = (page: Page, ids: readonly string[]) =>
  ids.filter((id) => !page.images.some((i) => i.asset.id === id)).length;

/** Pictures no longer linked to the one system shown: they may be here for the link alone. */
function unlinked(
  page: Page,
  ids: readonly string[],
  patch: (a: MediaAsset) => MediaAsset,
  droneIds: readonly string[] | undefined,
): number {
  const linked = (a: MediaAsset) => !!droneIds?.some((d) => a.verdicts?.[d]?.verdict === "fits");
  return page.images.filter(
    (i) => ids.includes(i.asset.id) && linked(i.asset) && !linked(patch(i.asset)),
  ).length;
}

/** Every stored picture, what is known about it and what can be done to it, and how the filters do. */
export function ImagesPage({
  search,
  onSearch,
}: {
  search: ImagesSearch;
  onSearch: (next: ImagesSearch) => void;
}) {
  return (
    <div className="space-y-4">
      <PageTitle subtitle="Sort the stored pictures, and see how well the filters do it on their own.">
        Images
      </PageTitle>
      <Segmented
        label="Part of the page"
        value={search.tab ?? "pictures"}
        options={[
          { value: "pictures", label: "Pictures" },
          { value: "filter", label: "People filter" },
          { value: "charts", label: "Charts" },
        ]}
        onChange={(tab) => {
          const { tab: _was, ...rest } = search;
          onSearch(tab === "pictures" ? rest : { ...rest, tab });
        }}
      />
      {search.tab === "filter" ? (
        <FilterReport />
      ) : search.tab === "charts" ? (
        <FilterCharts />
      ) : (
        <Pictures search={search} onSearch={onSearch} />
      )}
    </div>
  );
}

function Pictures({
  search,
  onSearch,
}: {
  search: ImagesSearch;
  onSearch: (next: ImagesSearch) => void;
}) {
  const view = search.view ?? "all";
  const from = search.from ?? 0;
  const attached = useAttached();
  const drones = useDrones();
  const svc = useServices();
  const names = useSystemNames();
  const [blur] = useImageBlur();
  const nameOf = useMemo(() => {
    const byId = new Map(svc.drones.list().map((d) => [d.id, d]));
    return (id: string) => {
      const d = byId.get(canonicalId(id, byId));
      return d && { id: d.id, name: names.of(d) };
    };
    // The repository is one object; `drones` says when what it holds has changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, drones, names]);
  // A merged entry answers to several ids; posts were filed under whichever one named the system.
  const droneIds = useMemo(
    () =>
      search.system
        ? [search.system, ...groupMembers(search.system, svc.drones.list()).map((d) => d.id)]
            .filter((id, i, all) => all.indexOf(id) === i)
            .slice(0, MAX_RESEMBLING_IDS)
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [svc, drones, search.system],
  );
  const ask = JSON.stringify({ view, offset: from, droneIds });
  const [answer, setAnswer] = useState<{
    ask: string;
    page?: Page;
    error?: string;
    /** Pictures changed here that the next ones may have moved up by, though none on show says so. */
    moved?: number;
  }>();
  const [open, setOpen] = useState<number | null>(null);
  /** Asks again for the same place: every picture shown there has left the view. */
  const [round, setRound] = useState(0);
  const reload = () => setRound((n) => n + 1);
  useEffect(() => {
    if (!attached) return;
    let live = true;
    setOpen(null);
    fetchImagePage({ data: JSON.parse(ask) })
      .then((p) => live && setAnswer({ ask, page: p }))
      .catch(
        (e: unknown) =>
          live && setAnswer({ ask, error: e instanceof Error ? e.message : String(e) }),
      );
    return () => {
      live = false;
    };
  }, [ask, attached, round]);

  const change = useCallback(
    (ids: readonly string[], patch: (a: MediaAsset) => MediaAsset) =>
      setAnswer(
        (was) =>
          was?.page && {
            ...was,
            moved:
              (was.moved ?? 0) + notOn(was.page, ids) + unlinked(was.page, ids, patch, droneIds),
            page: withImages(
              was.page,
              was.page.images.map((i) =>
                ids.includes(i.asset.id) ? { ...i, asset: patch(i.asset) } : i,
              ),
            ),
          },
      ),
    [droneIds],
  );
  const remove = useCallback(
    (ids: readonly string[]) =>
      setAnswer(
        (was) =>
          was?.page && {
            ...was,
            moved: (was.moved ?? 0) + notOn(was.page, ids),
            page: withImages(
              was.page,
              was.page.images.filter((i) => !ids.includes(i.asset.id)),
            ),
          },
      ),
    [],
  );

  // The last answer stays up while the next one is on its way.
  const shown = answer?.page;
  const loading = answer?.ask !== ask;
  /** Those that left the view are no longer in front of the next ones. In doubt one is shown twice. */
  const stay = shown?.images.filter(IN_VIEW[view]).length ?? 0;
  const next = from + Math.max(0, stay - (answer?.moved ?? 0));
  const total = shown?.counts[view] ?? 0;
  const goTo = (at: number) => {
    const { from: _was, ...rest } = search;
    onSearch(at > 0 ? { ...rest, from: at } : rest);
  };
  const setView = (v: ImageView) => {
    const { view: _was, from: _from, ...rest } = search;
    onSearch(v === "all" ? rest : { ...rest, view: v });
  };
  const setSystem = (id?: string) => {
    const { system: _was, from: _from, ...rest } = search;
    onSearch(id ? { ...rest, system: id } : rest);
  };
  const items = (shown?.images ?? []).map(({ asset, post }) => ({
    media: mediaOf(asset),
    dispatchId: post?.id ?? asset.firstDispatchId,
    sourceName: post?.sourceName || "A post no longer kept",
    at: post?.at ?? asset.storedAt,
    postUrl: post?.url || undefined,
  }));

  return (
    <Panel title="Pictures" right={<ImageBlurToggle />} contentClassName="space-y-4">
      <div role="group" aria-label="Which pictures" className="flex flex-wrap gap-1.5">
        {IMAGE_VIEWS.map((v) => (
          <FilterChip key={v} pressed={view === v} onClick={() => setView(v)}>
            {VIEW_LABEL[v]}
            {shown && (
              <span className="ml-1.5 font-mono tabular-nums">
                {shown.counts[v].toLocaleString("en-US")}
              </span>
            )}
          </FilterChip>
        ))}
      </div>
      <div className="max-w-md">
        {search.system ? (
          <Btn variant="ghost" size="sm" onClick={() => setSystem()}>
            Only {nameOf(search.system)?.name ?? "one system"}
            <X aria-hidden className="size-3.5" />
          </Btn>
        ) : (
          <SystemPicker
            label="Only one system's pictures"
            placeholder="Only one system's pictures…"
            options={drones}
            onPick={setSystem}
          />
        )}
      </div>
      <div className="space-y-1 text-sm text-muted-foreground">
        <p>{VIEW_HINT[view]}</p>
        <p>
          <b className="font-medium text-foreground">System</b>: shows a system or a part of one.{" "}
          <b className="font-medium text-foreground">People</b>: only people; hidden on the systems'
          pages, and the people filter learns from it.{" "}
          <b className="font-medium text-foreground">Not relevant</b>: anything else you do not want
          there; hidden, and the people filter learns nothing from it. The junk filter, switched on
          on the Operations page, learns from all three.
        </p>
      </div>
      {answer?.error && !loading && (
        <p role="alert" className="text-sm text-destructive">
          The pictures could not be read: {answer.error}
        </p>
      )}
      {!shown && !answer?.error && <Loading label="Loading pictures…" />}
      {shown && (
        <>
          {shown.images.length === 0 ? (
            <EmptyState>
              {(view === "missed" || view === "wrong") && shown.filterVersion === null
                ? "No version of the filter is in use, so there is nothing to hold it to."
                : "No picture here."}
            </EmptyState>
          ) : (
            <ul
              aria-busy={loading}
              className="grid grid-cols-1 gap-x-3 gap-y-5 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6"
            >
              {shown.images.map((image, i) => (
                <ImageTile
                  key={image.asset.id}
                  image={image}
                  blur={blur}
                  systems={drones}
                  nameOf={nameOf}
                  onOpen={() => setOpen(i)}
                  onChange={change}
                  onRemoved={remove}
                />
              ))}
            </ul>
          )}
          {(from > 0 || total > next) && (
            <nav aria-label="Pages" className="flex items-center justify-between gap-3">
              <Btn
                variant="ghost"
                disabled={loading || from <= 0}
                onClick={() => goTo(from - IMAGE_PAGE)}
              >
                Previous
              </Btn>
              <span className="font-mono text-xs text-muted-foreground">
                {from.toLocaleString("en-US")} before these,{" "}
                {Math.max(0, total - next).toLocaleString("en-US")} after
              </span>
              <Btn
                variant="ghost"
                disabled={loading || total <= next}
                onClick={() => (next === from ? reload() : goTo(next))}
              >
                Next
              </Btn>
            </nav>
          )}
        </>
      )}
      {open !== null && items.length > 0 && (
        <MediaLightbox
          items={items}
          index={open}
          onClose={() => setOpen(null)}
          assets={new Map(shown!.images.map((i) => [i.asset.id, i.asset]))}
          blur={blur}
          onRemoved={(id) => remove([id])}
        />
      )}
    </Panel>
  );
}

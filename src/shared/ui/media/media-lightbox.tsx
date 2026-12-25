import { useState } from "react";
import { imageAlt, startsBlurred, type PhotoGroup } from "@/entities/media/gallery";
import { IMAGE_INJECTION_NOTE, IMAGE_KIND_LABEL } from "@/entities/media/image-reading";
import { samePhoto } from "@/entities/media/phash";
import { mediaUrl, type DispatchMedia, type MediaAsset } from "@/entities/media/types";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { removeImage } from "@/shared/infra/media/media.functions";
import { DisclosureRow } from "../disclosure-row";
import { dateTime } from "../format";
import { ExternalSourceLink } from "../links";
import { Btn } from "../primitives";

/** One picture of one post, with what the lightbox says about where it came from. */
export interface LightboxItem {
  media: DispatchMedia;
  dispatchId: string;
  sourceName: string;
  at: string;
  /** The post's address: only ever behind the "Open original post" link the person clicks. */
  postUrl?: string | undefined;
}

/** The other posts that carried the photo, oldest first, each behind a link the person clicks. */
function AlsoPublished({ group }: { group: PhotoGroup }) {
  const others = group.posts.filter((p) => p.dispatchId !== group.firstSeen.dispatchId);
  if (others.length === 0) return null;
  return (
    <div className="space-y-0.5 pt-1">
      <p className="text-muted-foreground">Also published by</p>
      <ul className="space-y-0.5">
        {others.map((p) => (
          <li key={p.dispatchId}>
            <ExternalSourceLink href={p.url} className="font-mono">
              {p.at.slice(0, 10)} · {p.sourceName}
            </ExternalSourceLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * What a model says the picture is. All of it is a say-so: the resemblance is "unconfirmed", a
 * second reader's disagreement is shown and not hidden, and the text a model read is third-party
 * text, rendered as plain text and never as markup.
 */
function Reading({ asset }: { asset: MediaAsset }) {
  const r = asset.reading;
  const [textOpen, setTextOpen] = useState(false);
  if (!r) return null;
  const res = r.resembles;
  const w = res?.withdrawn;
  return (
    <div className="space-y-2 text-xs">
      <p>
        <span className="text-muted-foreground">A model read this as: </span>
        {IMAGE_KIND_LABEL[r.kind] ?? r.kind}
        {r.graphic && <span className="ml-1 text-warning">· graphic</span>}
      </p>
      {res && (
        <p className={cn(w && "text-muted-foreground")}>
          <span className={cn(w && "line-through")}>
            A model says it resembles {res.name} · unconfirmed
          </span>
          {w && <span className="block">A second reader did not agree: {w.reason}</span>}
          {!w && res.reviewed?.agrees && <span className="block">Second reader agrees</span>}
        </p>
      )}
      {r.text && (
        <DisclosureRow
          as="div"
          size="sm"
          title="Text a model read in this image"
          open={textOpen}
          onToggle={() => setTextOpen((o) => !o)}
        >
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words border border-border bg-secondary/40 p-2 font-mono text-2xs">
            {r.text}
          </pre>
        </DisclosureRow>
      )}
      {!!r.injectionPatterns?.length && <p className="text-warning">{IMAGE_INJECTION_NOTE}</p>}
    </div>
  );
}

function Remove({
  asset,
  onRemoved,
}: {
  asset: string;
  /** Every asset that went: the picture's other stored sizes go with it. */
  onRemoved: (removed: readonly string[]) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await removeImage({ data: { id: asset } });
      if (res.ok) onRemoved(res.removed);
      else setError(res.reason);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!confirm)
    return (
      <Btn size="sm" variant="danger" onClick={() => setConfirm(true)}>
        Remove image
      </Btn>
    );
  return (
    <div className="space-y-2 border border-destructive/50 p-2 text-xs">
      <p>
        This picture is deleted in every size stored, taken off every post that carries it, and
        never stored again.
      </p>
      <div className="flex gap-2">
        <Btn size="sm" variant="danger" disabled={busy} onClick={go}>
          Delete for good
        </Btn>
        <Btn size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
          Cancel
        </Btn>
      </div>
      {error && <p className="text-destructive">Not removed: {error}</p>}
    </div>
  );
}

/** The other stored files of one photo: another size, encoding or crop, each opened on its own. */
function OtherVersions({ assets }: { assets: readonly string[] }) {
  if (assets.length === 0) return null;
  return (
    <p className="text-muted-foreground">
      Other versions:{" "}
      {assets.map((a, i) => (
        <span key={a}>
          {i > 0 && ", "}
          <a
            href={mediaUrl(a)}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open version ${i + 2}`}
            className="underline underline-offset-2 hover:text-foreground"
          >
            {i + 2}
          </a>
        </span>
      ))}
    </p>
  );
}

export function MediaLightbox({
  items,
  index,
  onClose,
  assets,
  groups,
  blur = true,
  onRemoved,
  placeholder,
}: {
  items: readonly LightboxItem[];
  index: number;
  onClose: () => void;
  assets?: ReadonlyMap<string, MediaAsset> | undefined;
  /** When given, the lightbox says where this system first saw the photo and how many outlets carried it. */
  groups?: readonly PhotoGroup[] | undefined;
  blur?: boolean;
  onRemoved?: (asset: string) => void;
  /** Local illustration for a preview without a stored asset. */
  placeholder?: React.ReactElement;
}) {
  const [at, setAt] = useState(index);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const list = items.filter((it) => !gone.has(it.media.asset!));
  if (list.length === 0) return null;
  // An index outside the list (a caller that could not place the picture) opens the first.
  const i = Math.max(0, Math.min(at, list.length - 1));
  const it = list[i]!;
  const m = it.media;
  const asset = assets?.get(m.asset!);
  const group =
    groups?.find((g) => g.asset === m.asset) ??
    groups?.find((g) => !!m.phash && samePhoto(g.phash, m.phash));
  const step = (d: number) => setAt((i + d + list.length) % list.length);
  const hidden = startsBlurred(blur, asset) && !shown.has(m.asset!);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-5xl grid-rows-[auto_1fr] md:grid-cols-[minmax(0,1fr)_18rem]"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") step(1);
          else if (e.key === "ArrowLeft") step(-1);
        }}
      >
        <DialogTitle className="sr-only">Image from {it.sourceName}</DialogTitle>
        <DialogDescription className="sr-only">
          Image {i + 1} of {list.length}
        </DialogDescription>
        <div className="relative flex min-h-0 items-center justify-center bg-black/40">
          {m.asset ? (
            <img
              src={mediaUrl(m.asset)}
              alt={imageAlt(it.sourceName, asset)}
              referrerPolicy="no-referrer"
              decoding="async"
              className={cn("max-h-[70vh] max-w-full object-contain", hidden && "blur-2xl")}
            />
          ) : (
            placeholder
          )}
          {hidden && (
            <Btn
              size="sm"
              className="absolute"
              onClick={() => setShown(new Set([...shown, m.asset!]))}
            >
              Show image
            </Btn>
          )}
          {list.length > 1 && (
            <>
              <Btn
                size="icon"
                variant="ghost"
                aria-label="Previous image"
                className="absolute left-1 top-1/2 bg-background/70"
                onClick={() => step(-1)}
              >
                ‹
              </Btn>
              <Btn
                size="icon"
                variant="ghost"
                aria-label="Next image"
                className="absolute right-1 top-1/2 bg-background/70"
                onClick={() => step(1)}
              >
                ›
              </Btn>
            </>
          )}
        </div>
        <div className="min-w-0 space-y-3 text-sm">
          <dl className="space-y-1 text-xs">
            <div>
              <dt className="inline text-muted-foreground">Source: </dt>
              <dd className="inline">{it.sourceName}</dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">Date: </dt>
              <dd className="inline font-mono">{dateTime(it.at)}</dd>
            </div>
            {m.width && m.height && (
              <div>
                <dt className="inline text-muted-foreground">Size: </dt>
                <dd className="inline font-mono">
                  {m.width} × {m.height}
                </dd>
              </div>
            )}
            {m.kind === "video_thumb" && <p className="text-muted-foreground">A video still.</p>}
            {m.kind === "link_preview" && (
              <p className="text-muted-foreground">The preview picture of a linked page.</p>
            )}
          </dl>
          {group && (
            <div className="space-y-1 text-xs">
              <p>
                First seen here {group.firstSeen.at.slice(0, 10)} · {group.firstSeen.sourceName}
              </p>
              <p className="text-muted-foreground">
                Carried by {group.outlets} {group.outlets === 1 ? "outlet" : "outlets"}
                {group.assets.length > 1 && ` · ${group.assets.length} versions`}
              </p>
              <OtherVersions assets={group.assets.filter((a) => a !== m.asset)} />
              <AlsoPublished group={group} />
            </div>
          )}
          {asset && <Reading asset={asset} />}
          {it.postUrl && (
            <ExternalSourceLink href={it.postUrl} className="font-mono text-xs">
              Open original post
            </ExternalSourceLink>
          )}
          {m.asset && (
            <div>
              <Remove
                key={m.asset}
                asset={m.asset!}
                onRemoved={(removed) => {
                  const next = new Set([...gone, ...removed]);
                  setGone(next);
                  for (const a of removed) onRemoved?.(a);
                  if (items.every((x) => next.has(x.media.asset!))) onClose();
                }}
              />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

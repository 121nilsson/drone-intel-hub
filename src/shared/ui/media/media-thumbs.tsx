import { useState } from "react";
import { imageAlt, startsBlurred, unstoredNote } from "@/entities/media/gallery";
import { mediaUrl, type DispatchMedia, type MediaAsset } from "@/entities/media/types";
import { cn } from "@/lib/utils";

/**
 * The pictures of one post as a row of small squares. Only the app's own copy is ever a `src`
 * (`mediaUrl`): the link the source wrote would make the browser fetch from the channel's host and
 * tell it who is looking. A picture the app does not hold is a line of text, nothing else.
 */

const KIND_NOTE: Partial<Record<DispatchMedia["kind"], string>> = {
  video_thumb: "video still",
  link_preview: "link preview",
};

export function Thumb({
  m,
  sourceName,
  blur,
  asset,
  onOpen,
  size = "h-16 w-16",
  label,
  placeholder,
}: {
  m: DispatchMedia;
  sourceName: string;
  blur: boolean;
  asset?: MediaAsset | undefined;
  onOpen: () => void;
  size?: string;
  label?: string | undefined;
  placeholder?: React.ReactElement;
}) {
  const [revealed, setRevealed] = useState(false);
  const blurred = !revealed && startsBlurred(blur, asset);
  const note = label ?? KIND_NOTE[m.kind];
  return (
    <span
      className={cn(
        "group relative inline-block shrink-0 overflow-hidden border border-border",
        size,
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${imageAlt(sourceName, asset)}`}
        className="block h-full w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        {m.asset ? (
          <img
            src={mediaUrl(m.asset, "thumb")}
            alt={imageAlt(sourceName, asset)}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className={cn("h-full w-full object-cover", blurred && "blur-md")}
          />
        ) : (
          placeholder
        )}
      </button>
      {blurred && (
        <button
          type="button"
          onClick={() => setRevealed(true)}
          aria-label="Show image"
          className="absolute inset-x-0 bottom-0 bg-background/80 px-1 py-0.5 font-mono text-2xs text-foreground opacity-80 hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100"
        >
          Show
        </button>
      )}
      {note && (
        <span className="pointer-events-none absolute left-0 top-0 bg-background/80 px-1 font-mono text-2xs text-muted-foreground">
          {note}
        </span>
      )}
    </span>
  );
}

export function MediaThumbs({
  media,
  max = 4,
  blur,
  assets,
  sourceName = "this source",
  onOpen,
}: {
  media: readonly DispatchMedia[];
  max?: number;
  blur: boolean;
  assets?: ReadonlyMap<string, MediaAsset> | undefined;
  sourceName?: string;
  /** Index among the stored pictures of `media`, in order. */
  onOpen: (index: number) => void;
}) {
  const stored = media.filter((m) => m.asset);
  const note = unstoredNote(media.filter((m) => !m.asset));
  if (stored.length === 0 && !note) return null;
  const more = stored.length - max;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {stored.slice(0, max).map((m, i) => (
        <Thumb
          key={`${m.asset}-${i}`}
          m={m}
          sourceName={sourceName}
          blur={blur}
          asset={assets?.get(m.asset!)}
          onOpen={() => onOpen(i)}
        />
      ))}
      {more > 0 && (
        <button
          type="button"
          onClick={() => onOpen(max)}
          aria-label={`Show ${more} more images`}
          className="flex h-16 w-16 items-center justify-center border border-border font-mono text-xs text-muted-foreground hover:text-foreground"
        >
          +{more}
        </button>
      )}
      {note && <span className="font-mono text-xs text-muted-foreground">{note}</span>}
    </div>
  );
}

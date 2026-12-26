import { Link } from "@tanstack/react-router";
import { Link2, ThumbsDown, ThumbsUp, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { Drone } from "@/entities/drone/types";
import { KIND_LABEL, mediaOf } from "@/entities/media/gallery";
import { screenedOut } from "@/entities/media/people-filter";
import type { ImageMarkValue, MediaAsset } from "@/entities/media/types";
import { cn } from "@/lib/utils";
import type { LibraryImage } from "@/shared/contracts/image-library";
import { setImageMark, setImageVerdict } from "@/shared/infra/media/media.functions";
import { dateTime } from "@/shared/ui/format";
import { RemoveImage, Thumb } from "@/shared/ui/media";
import { Btn, Tag } from "@/shared/ui/primitives";
import { SystemPicker } from "@/shared/ui/system-picker";

/** What decides where the picture is shown now, in the order it is decided. */
function Standing({ asset }: { asset: MediaAsset }) {
  if (asset.mark?.value === "hide") return <Tag tone="warning">Hidden by you</Tag>;
  if (asset.mark?.value === "system") return <Tag tone="success">Shows a system, you said</Tag>;
  if (asset.reading)
    return (
      <Tag tone={asset.reading.kind === "people" ? "warning" : "default"}>
        Read as {KIND_LABEL[asset.reading.kind] ?? asset.reading.kind}
      </Tag>
    );
  if (screenedOut(asset)) return <Tag tone="warning">Set aside by the people filter</Tag>;
  return <Tag tone="muted">Not read yet</Tag>;
}

const linkedTo = (a: MediaAsset) =>
  Object.entries(a.verdicts ?? {}).flatMap(([id, v]) => (v.verdict === "fits" ? [id] : []));

/**
 * One stored picture with everything that can be done to it. The thumbs are about the picture itself
 * and hold on every page; linking says which system it shows. Neither moves the post's text.
 */
export function ImageTile({
  image: { asset, post },
  blur,
  systems,
  nameOf,
  onOpen,
  onChange,
  onRemoved,
}: {
  image: LibraryImage;
  blur: boolean;
  systems: readonly Drone[];
  /** The entry an id stands for today, after merges; undefined when it is gone. */
  nameOf: (id: string) => { id: string; name: string } | undefined;
  onOpen: () => void;
  /** The records that changed: a thumb is given to every copy of the picture. */
  onChange: (ids: readonly string[], patch: (a: MediaAsset) => MediaAsset) => void;
  onRemoved: (ids: readonly string[]) => void;
}) {
  const [panel, setPanel] = useState<"link" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const source = post?.sourceName || "A post no longer kept";

  const run = async (work: () => Promise<{ ok: true } | { ok: false; reason: string }>) => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await work();
      if (!r.ok) setError(`Not saved: ${r.reason}`);
    } catch (e) {
      setError(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const press = (value: ImageMarkValue) =>
    run(async () => {
      const r = await setImageMark({
        data: { id: asset.id, value: asset.mark?.value === value ? null : value },
      });
      if (r.ok)
        onChange(r.ids, ({ mark: _old, ...a }) => (r.mark ? { ...a, mark: r.mark } : { ...a }));
      return r;
    });
  const link = (droneId: string, verdict: "fits" | null) =>
    run(async () => {
      const r = await setImageVerdict({ data: { id: asset.id, droneId, verdict } });
      if (r.ok) {
        onChange([asset.id], (a) => ({ ...a, verdicts: r.verdicts }));
        setPanel(null);
      }
      return r;
    });

  const thumb = (value: ImageMarkValue, label: string, Icon: typeof ThumbsUp) => {
    const on = asset.mark?.value === value;
    const says = on ? `${label} (press again to take it back)` : label;
    return (
      <Btn
        variant="quiet"
        size="icon"
        disabled={busy}
        aria-pressed={on}
        aria-label={says}
        title={says}
        onClick={() => void press(value)}
        className={cn("size-8 pointer-coarse:size-11", on && "text-primary")}
      >
        <Icon aria-hidden className="size-4" strokeWidth={on ? 2.25 : 1.5} />
      </Btn>
    );
  };
  const opener = (which: "link" | "remove", label: string, Icon: typeof ThumbsUp) => (
    <Btn
      variant="quiet"
      size="icon"
      aria-expanded={panel === which}
      aria-label={label}
      title={label}
      onClick={() => setPanel(panel === which ? null : which)}
      className={cn("size-8 pointer-coarse:size-11", panel === which && "text-primary")}
    >
      <Icon aria-hidden className="size-4" strokeWidth={1.5} />
    </Btn>
  );

  return (
    <li className="flex min-w-0 flex-col gap-1.5">
      <Thumb
        m={mediaOf(asset)}
        sourceName={source}
        blur={blur}
        asset={asset}
        size="aspect-square w-full"
        onOpen={onOpen}
      />
      <div className="-mx-1.5 flex items-center">
        {thumb("system", "Shows a system", ThumbsUp)}
        {thumb("hide", "Only people: hide it on every page", ThumbsDown)}
        {opener("link", "Link to a system", Link2)}
        <span className="flex-1" />
        {opener("remove", "Delete the picture", Trash2)}
      </div>
      {panel === "link" && (
        <SystemPicker
          label="System this picture shows"
          placeholder="Name of the system…"
          options={systems}
          onPick={(id) => void link(id, "fits")}
        />
      )}
      {panel === "remove" && (
        <RemoveImage asset={asset.id} onRemoved={onRemoved} onCancel={() => setPanel(null)} />
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div>
        <Standing asset={asset} />
      </div>
      {linkedTo(asset).map((id) => {
        const system = nameOf(id);
        return (
          <p key={id} className="flex min-w-0 items-center gap-1 text-xs">
            <span className="min-w-0 truncate">
              Linked to{" "}
              {system ? (
                <Link
                  to="/systems/$id"
                  params={{ id: system.id }}
                  className="font-medium hover:text-primary"
                >
                  {system.name}
                </Link>
              ) : (
                "an entry that is gone"
              )}
            </span>
            <Btn
              variant="quiet"
              size="icon"
              disabled={busy}
              aria-label={`Unlink from ${system?.name ?? "the entry"}`}
              title="Unlink"
              onClick={() => void link(id, null)}
              className="size-6 shrink-0 pointer-coarse:size-9"
            >
              <X aria-hidden className="size-3.5" />
            </Btn>
          </p>
        );
      })}
      <p className="min-w-0 truncate text-xs text-muted-foreground" title={post?.opening}>
        {source}
        {post && <span className="font-mono"> · {dateTime(post.at).slice(0, 10)}</span>}
      </p>
    </li>
  );
}

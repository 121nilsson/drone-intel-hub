import { Link } from "@tanstack/react-router";
import { Drone as DroneIcon, EyeOff, Link2, Trash2, Users, X, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { Drone } from "@/entities/drone/types";
import { setAsideAsJunk } from "@/entities/media/junk-filter";
import { KIND_LABEL, mediaOf } from "@/entities/media/gallery";
import { peopleLabel, screenedOut } from "@/entities/media/people-filter";
import type { ImageMarkValue, MediaAsset } from "@/entities/media/types";
import { cn } from "@/lib/utils";
import type { LibraryImage } from "@/shared/contracts/image-library";
import { setImageMark, setImageVerdict } from "@/shared/infra/media/media.functions";
import { dateTime } from "@/shared/ui/format";
import { RemoveImage, Thumb } from "@/shared/ui/media";
import { Btn, Tag } from "@/shared/ui/primitives";
import { SystemPicker } from "@/shared/ui/system-picker";
import { mistakeIn } from "./in-view";

/** What decides where the picture is shown now, in the order it is decided. */
function Standing({ asset }: { asset: MediaAsset }) {
  // Which mark it is shows on the buttons above.
  if (asset.mark?.value === "system") return <Tag tone="success">Marked by you</Tag>;
  if (asset.mark) return <Tag tone="warning">Hidden by you</Tag>;
  if (setAsideAsJunk(asset)) return <Tag tone="warning">Set aside as not relevant</Tag>;
  if (asset.reading)
    return (
      <Tag tone={asset.reading.kind === "people" ? "warning" : "default"}>
        Read as {KIND_LABEL[asset.reading.kind] ?? asset.reading.kind}
      </Tag>
    );
  if (screenedOut(asset)) return <Tag tone="warning">Set aside by the filter</Tag>;
  return <Tag tone="muted">Not read yet</Tag>;
}

/** What an analyst can say a picture is. One at a time; the same one again takes it back. */
const MARKS: readonly { value: ImageMarkValue; label: string; does: string; Icon: LucideIcon }[] = [
  {
    value: "system",
    label: "System",
    does: "shows a system or a part of one; never set aside as people",
    Icon: DroneIcon,
  },
  {
    value: "hide",
    label: "People",
    does: "only people; hidden on every system's page, and the people filter learns from it",
    Icon: Users,
  },
  {
    value: "irrelevant",
    label: "Not relevant",
    does: "neither; hidden on every system's page, and the junk filter learns from it",
    Icon: EyeOff,
  },
];

const linkedTo = (a: MediaAsset) =>
  Object.entries(a.verdicts ?? {}).flatMap(([id, v]) => (v.verdict === "fits" ? [id] : []));

/**
 * One stored picture with everything that can be done to it. The marks are about the picture itself
 * and hold on every page; linking says which system it shows. Neither moves the post's text.
 */
export function ImageTile({
  image,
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
  /** The records that changed: a mark is given to every copy of the picture. */
  onChange: (ids: readonly string[], patch: (a: MediaAsset) => MediaAsset) => void;
  onRemoved: (ids: readonly string[]) => void;
}) {
  const { asset, post } = image;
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

  const opener = (which: "link" | "remove", label: string, Icon: LucideIcon) => (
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
      <div
        role="group"
        aria-label="What the picture is"
        className="grid grid-cols-3 overflow-hidden rounded-md border border-border"
      >
        {MARKS.map(({ value, label, does, Icon }) => {
          const on = asset.mark?.value === value;
          return (
            <Btn
              key={value}
              variant="quiet"
              disabled={busy}
              aria-pressed={on}
              title={`${label}: ${does}${on ? ". Press again to take it back" : ""}`}
              onClick={() => void press(value)}
              className={cn(
                "min-h-11 min-w-0 flex-col justify-start gap-0.5 rounded-none border-0 border-l border-border px-0.5 py-1.5 text-center text-2xs leading-tight font-medium first:border-l-0 focus-visible:-outline-offset-2",
                on && "bg-selected text-primary hover:bg-selected hover:text-primary",
              )}
            >
              <Icon aria-hidden className="size-4 shrink-0" strokeWidth={on ? 2.25 : 1.5} />
              {label}
            </Btn>
          );
        })}
      </div>
      <div className="flex items-center">
        <span className="min-w-0 flex-1">
          <Standing asset={asset} />
        </span>
        {opener("link", "Link to a system", Link2)}
        {opener("remove", "Delete the picture", Trash2)}
      </div>
      {/* People with a system in the picture are on neither side of the score. */}
      {image.filter?.control && mistakeIn(image) && peopleLabel(asset) !== undefined && (
        <p
          className="text-xs text-muted-foreground"
          title="Kept out of every training, to score the filter on"
        >
          Control picture
        </p>
      )}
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

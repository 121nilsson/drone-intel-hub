import { readImageHeader } from "@/entities/media/image-format";
import { isAssetId } from "@/entities/media/types";
import { mediaStore } from "@/shared/infra/media/select.server";
import { serverServices } from "@/shared/infra/server-services.server";

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * The app's own copy of a stored image. The type comes from the bytes, never from a record or a
 * URL; the headers keep the file inert even if it were not an image (no script, no framing, no
 * sniffing) and keep the analyst's address out of any request the picture could trigger.
 */
export async function serveMedia(id: string, variant: "original" | "thumb"): Promise<Response> {
  if (!isAssetId(id)) return notFound();
  const store = mediaStore();
  if (!store.available) return notFound();
  const record = await serverServices().media.get(id);
  if (record?.removed) return notFound();
  const bytes =
    (variant === "thumb" ? await store.get(id, "thumb") : null) ??
    (await store.get(id, "original"));
  if (!bytes) return notFound();
  const header = readImageHeader(bytes);
  if (!header) return notFound();
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": header.mime,
      "Content-Length": String(bytes.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, max-age=31536000, immutable",
      "Content-Disposition": "inline",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
    },
  });
}

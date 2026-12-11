/** The thin entry the /media/$id route calls; the work is in serve-media.server.ts. */
export async function mediaResponse(request: Request, id: string): Promise<Response> {
  const { serveMedia } = await import("./serve-media.server");
  const variant = new URL(request.url).searchParams.get("v") === "thumb" ? "thumb" : "original";
  return await serveMedia(id, variant);
}

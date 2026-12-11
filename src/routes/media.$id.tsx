import { createFileRoute } from "@tanstack/react-router";
import { mediaResponse } from "@/shared/infra/media/serve-media.functions";

/** The app's own copy of a stored image: the only address an `<img>` may use. */
export const Route = createFileRoute("/media/$id")({
  server: {
    handlers: {
      GET: ({ request, params }) => mediaResponse(request, params.id),
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { healthResponse } from "@/shared/infra/ops/ops.functions";

/** Whether the server and its database answer; Docker's healthcheck reads it. JSON, never cached. */
export const Route = createFileRoute("/health")({
  server: {
    handlers: {
      GET: () => healthResponse(),
    },
  },
});

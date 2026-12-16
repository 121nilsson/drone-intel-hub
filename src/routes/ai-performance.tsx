import { createFileRoute } from "@tanstack/react-router";
import { AiPerformancePage } from "@/features/autonomy/ai-performance-page";

export const Route = createFileRoute("/ai-performance")({
  head: () => ({
    meta: [
      { title: "AI performance & budget — DRONE//INT" },
      {
        name: "description",
        content: "Provider budgets, weekly forecasts, model latency and extraction quality.",
      },
    ],
  }),
  component: AiPerformancePage,
});

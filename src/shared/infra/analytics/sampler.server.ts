import { catalogueMetrics } from "@/entities/analytics/catalog";
import { specIdentity } from "@/entities/drone/claim-review";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import { createHash } from "node:crypto";
import { getEnabledProviders, getProviderModel, hasProviderApiKey } from "../ai-providers";
import { readLoopCap } from "../autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "../autonomy/switches.server";
import { BREAKER_CATEGORIES } from "../identity/invariants.server";
import { PIPELINE_VERSION } from "../ingest/pipeline-version";
import { serverServices } from "../server-services.server";

export function gradesOf(raw: Drone[]) {
  const grades: Record<string, string> = {};
  const seen = new Map<string, string>();
  let skipped = 0;
  for (const d of raw)
    for (const s of d.specs)
      for (const c of s.claims) {
        if (!c.id) {
          skipped++;
          continue;
        }
        const key = createHash("sha256")
          .update(
            JSON.stringify([
              d.id,
              specIdentity(s),
              c.id,
              c.source,
              c.sourceId,
              c.value,
              c.date,
              c.sourceUnit,
              c.evidence,
              c.raw,
              c.contextAnchor,
            ]),
          )
          .digest("hex");
        const previous = seen.get(c.id);
        if (previous) {
          if (grades[previous]) skipped++;
          delete grades[previous];
          skipped++;
          continue;
        }
        seen.set(c.id, key);
        grades[key] = c.verification?.state ?? "unverified";
      }
  return { grades, skipped };
}
export async function sampleAnalytics(now = new Date()) {
  if (!autonomySwitchEnabled("analytics_history"))
    return { ran: false, reason: "Analytics history off" };
  const { analytics, backend } = serverServices();
  if (!analytics) return { ran: false, reason: "No database" };
  const store = await backend.documents();
  const [drones, sources, sizes] = await Promise.all([
    store.load("drones"),
    store.load("sources"),
    analytics.sizes(),
  ]);
  const raw = (drones ?? []).map((d) => d.doc);
  const { grades, skipped } = gradesOf(raw);
  const usage = process.resourceUsage(),
    uptime = process.uptime();
  const metrics: Record<string, number> = {
    ...sizes,
    ...catalogueMetrics(catalogueView(raw)),
    skipped,
    sources: (sources ?? []).filter((s) => s.doc.autoSync).length,
    models: new Set(
      getEnabledProviders()
        .filter(hasProviderApiKey)
        .flatMap((p) => [
          p.name + " / " + getProviderModel(p, "tier1"),
          p.name + " / " + getProviderModel(p, "tier2"),
        ]),
    ).size,
    ["pipeline " + PIPELINE_VERSION]: 1,
    rss: process.memoryUsage().rss,
    cpu: (usage.userCPUTime + usage.systemCPUTime) / Math.max(1, uptime) / 10000,
    io: (usage.fsRead + usage.fsWrite) / Math.max(1, uptime),
  };
  for (const c of BREAKER_CATEGORIES) {
    const cap = await readLoopCap(c.loop, [c.applied], c.max, now);
    if (cap.reason === "ledger unreadable") continue;
    metrics["cap " + c.name] = cap.cap;
    if (cap.reversalRate !== null) metrics["reversals " + c.name] = cap.reversalRate * 100;
  }
  const ran = await analytics.save(now.getTime(), metrics, grades);
  return { ran, reason: ran ? "Hourly analytics sample saved" : "Already measured" };
}

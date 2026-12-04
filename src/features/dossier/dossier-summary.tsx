import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { translateText, generateSystemSummary } from "@/shared/infra/ai-proxy.functions";
import { buildSystemEvidenceDigest } from "@/shared/infra/system-evidence-digest";
import { useAttached, useServices } from "@/shared/infra/use-services";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import { awaitingBrief } from "./summary-view";
import { type Drone } from "@/entities/drone/types";

export function DossierSummary({
  drone,
  svc,
}: {
  drone: Drone;
  svc: ReturnType<typeof useServices>;
}) {
  const translateFn = useServerFn(translateText);
  // The repository is stable; `svc` itself changes whenever any setting does, and depending on it
  // here sent a new translation request for every change while the page was opening.
  const drones = svc.drones;
  const generateFn = useServerFn(generateSystemSummary);
  const generatedSummary = drone.llmSummary;
  const sourceSummary = drone.summary;
  const storageSummary = drone.summaryEnglish;
  // Text that is already English is not sent anywhere: a translator given English has no target.
  const likelyEnglish = Boolean(generatedSummary) || detectLanguagePreD0(sourceSummary) === "en";
  // Nothing below starts before the store has attached, because the server's AI configuration
  // arrives with it. Starting earlier meant acting on defaults and then again on the real values.
  const ready = useAttached();
  const [briefError, setBriefError] = useState<string | null>(null);
  const briefAttempted = useRef<string | null>(null);
  const briefFingerprint = buildSystemEvidenceDigest(drone).fingerprint;
  const briefStale =
    !drone.llmSummaryGeneratedAt ||
    Date.now() - Date.parse(drone.llmSummaryGeneratedAt) > 7 * 24 * 60 * 60 * 1000;
  // A brief whose overview is a fenced or raw JSON blob is the earlier parser's failure, not a
  // brief; detecting it makes opening the card regenerate through the fixed parser at once.
  const briefIsBlob =
    !!drone.llmBrief &&
    !drone.llmBrief.verified.length &&
    /^\s*(```|\{|\[)/.test(drone.llmBrief.overview);
  const briefNeedsWork =
    !generatedSummary ||
    drone.llmSummaryFingerprint !== briefFingerprint ||
    briefStale ||
    briefIsBlob;
  const holdTranslation = awaitingBrief({
    ready,
    aiConfigured: svc.aiConfigured,
    briefNeedsWork,
    briefError,
    hasBrief: Boolean(drone.llmBrief),
  });

  useEffect(() => {
    if (drone.llmBrief || storageSummary || likelyEnglish || generatedSummary || holdTranslation) {
      return;
    }
    let cancelled = false;
    void translateFn({ data: { text: sourceSummary } })
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          try {
            drones.upsert({ ...drone, summaryEnglish: res.translated }, (fresh) => ({
              ...fresh,
              summaryEnglish: res.translated,
            }));
          } catch (err) {
            console.warn("[dossier] could not persist translated summary", err);
          }
        }
      })
      .catch(() => {
        // Translation errors are hidden with the unavailable summary.
      });
    return () => {
      cancelled = true;
    };
  }, [
    drone,
    generatedSummary,
    likelyEnglish,
    sourceSummary,
    storageSummary,
    drones,
    holdTranslation,
    translateFn,
  ]);

  const runBriefGeneration = useCallback(async () => {
    if (!svc.aiConfigured) {
      setBriefError("Configure an AI model in settings to generate a system brief.");
      return;
    }
    if (!briefNeedsWork) return;
    setBriefError(null);
    try {
      const result = await generateFn({ data: { drone } });
      if (!result.ok) {
        setBriefError(result.error);
        return;
      }
      const generatedAt = new Date().toISOString();
      const brief = {
        llmSummary: result.summary,
        llmBrief: result.brief,
        llmSummaryGeneratedAt: generatedAt,
        llmSummaryFingerprint: briefFingerprint,
      };
      svc.drones.upsert({ ...drone, ...brief }, (fresh) => ({ ...fresh, ...brief }));
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : "AI brief failed");
    }
  }, [briefNeedsWork, briefFingerprint, drone, svc, generateFn]);

  useEffect(() => {
    if (!ready || !svc.aiConfigured) return;
    if (!briefNeedsWork) return;
    const generationKey = `${drone.id}:${briefFingerprint}:${drone.llmSummaryGeneratedAt ?? "never"}`;
    if (briefAttempted.current === generationKey) return;
    briefAttempted.current = generationKey;
    void runBriefGeneration();
  }, [
    briefFingerprint,
    briefNeedsWork,
    drone.id,
    drone.llmSummaryGeneratedAt,
    ready,
    svc.aiConfigured,
    runBriefGeneration,
  ]);

  return <p className="mt-2 text-sm text-muted-foreground">Summary unavailable</p>;
}

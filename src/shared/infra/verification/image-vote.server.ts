import { stampImageVotes } from "@/entities/drone/image-vote";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { imageReaderStandings } from "@/shared/infra/media/reader-controls.server";
import type { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

/**
 * Re-stamp the image reader's vote on every claim whose figure only an image carries, from the
 * standings its drawn controls have earned (media:review keeps them). Best effort: a failure
 * leaves the votes as they were, which the next run corrects. Switch off, or no vision model
 * configured, takes every vote back; each vote given or taken back is one ledger event.
 */
export async function stampImageReaderVotes(drones: LocalDroneRepository): Promise<void> {
  try {
    const enabled = autonomySwitchEnabled("image_reader_vote");
    const reading = enabled ? await imageReaderStandings() : null;
    const standings = reading?.standings ?? null;
    const reader = reading ? { provider: reading.provider, model: reading.model } : null;
    const at = new Date().toISOString();
    const events: Array<{
      change: ReturnType<typeof stampImageVotes>["changes"][number];
      droneId: string;
      droneName: string;
    }> = [];
    for (const d of drones.list()) {
      const stamped = stampImageVotes(d, standings, reader, at);
      if (stamped.drone === d) continue;
      for (const change of stamped.changes)
        events.push({ change, droneId: d.id, droneName: d.name });
      drones.upsert(stamped.drone, (fresh) => stampImageVotes(fresh, standings, reader, at).drone);
    }
    await drones.flush();
    for (const { change: c, droneId, droneName } of events) {
      const applied = c.to === "applied";
      const rested = c.standing
        ? { decided: c.standing.decided, errors: c.standing.errors, bound: c.standing.bound }
        : undefined;
      await recordAutonomyEvent({
        action: applied ? "image_vote_applied" : "image_vote_unapplied",
        actor: "verification:image",
        actorKind: "verifier",
        targetCollection: "drones",
        targetId: `${droneId}/${c.specKey}/${c.claimId}`,
        category: `${c.script}`,
        before: { grade: applied ? "unconfirmed" : "confirmed" },
        after: {
          grade: applied ? "confirmed" : "unconfirmed",
          script: c.script,
          ...(c.provider ? { provider: c.provider } : {}),
          ...(c.model ? { model: c.model } : {}),
          ...(rested ?? {}),
        },
        reason: applied
          ? `${droneName}: the figure was read from an image, and the image reader's controls in ${c.script} are within budget${rested ? ` (${rested.decided} decided, ${rested.errors} errors, bound ${rested.bound.toFixed(3)})` : ""}`
          : `${droneName}: the image reader's vote in ${c.script} was taken back (controls over budget or too few, the model changed, the claim no longer rests on an image, or IMAGE_READER_VOTE=off); the figure is unconfirmed again`,
        reversible: true,
      });
    }
  } catch (e) {
    console.warn("[verification:image] could not stamp image reader votes", e);
  }
}

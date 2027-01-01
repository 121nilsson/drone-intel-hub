import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  ledger: {
    append: vi.fn(async (_r: unknown): Promise<string | null> => "e1"),
    pruneHeartbeats: vi.fn(async () => {}),
    markReversed: vi.fn(async (..._a: string[]) => {}),
    recent: vi.fn(async () => []),
    byActions: vi.fn(async () => []),
  },
}));

vi.mock("@/shared/infra/server-services.server", () => ({
  serverServices: () => ({ ledger: hoisted.ledger }),
}));

import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import {
  AUTONOMY_EVENT_KINDS,
  WITHDRAWAL_OF,
  type AutonomyEventKind,
} from "@/shared/contracts/verification";

const base = {
  actor: "test",
  actorKind: "system" as const,
  targetCollection: "drones",
  targetId: "d1/c1",
};

beforeEach(() => vi.clearAllMocks());

describe("a withdrawal event links back to the event it undoes", () => {
  it("names each withdrawal's applied kind, and both are real event kinds", () => {
    expect(WITHDRAWAL_OF).toEqual({
      alias_auto_unapplied: "alias_auto_applied",
      alias_demotion_withdrawn: "alias_auto_demoted",
      entailment_vote_unapplied: "entailment_vote_applied",
      entailment_objection_unapplied: "entailment_objection_applied",
      entailment_hold_released: "entailment_hold_applied",
      figure_kind_released: "figure_kind_held",
      image_vote_unapplied: "image_vote_applied",
      merge_auto_unapplied: "merge_auto_applied",
      split_auto_unapplied: "split_auto_applied",
      family_class_auto_unapplied: "family_class_auto_applied",
      scope_auto_unapplied: "scope_auto_applied",
      flight_profile_auto_unapplied: "flight_profile_auto_applied",
      entry_auto_restored: "entry_auto_retired",
      relation_auto_unapplied: "relation_auto_applied",
      relation_demotion_withdrawn: "relation_auto_demoted",
      maker_quote_withdrawn: "maker_quote_added",
      correction_unapplied: "correction_applied",
      spec_key_unmapped: "spec_key_mapped",
      taxonomy_alias_withdrawn: "taxonomy_alias_applied",
      origin_auto_unapplied: "origin_auto_applied",
      source_discovery_withdrawn: "source_discovered",
      relevance_hint_withdrawn: "relevance_hint_learned",
      model_route_unapplied: "model_route_applied",
      extraction_hint_unapplied: "extraction_hint_applied",
      duplicate_distinct_withdrawn: "duplicate_marked_distinct",
      verifier_path_released: "verifier_path_held",
      external_answer_withdrawn: "external_answer_added",
      gap_search_undone: "gap_searched",
      archive_texts_restored: "archive_posts_requeued",
      page_dates_withdrawn: "pages_dated",
      incidents_withdrawn: "incidents_read",
      image_copies_withdrawn: "image_copies_found",
      people_filter_released: "people_filter_set_aside",
      people_filter_version_withdrawn: "people_filter_version_adopted",
      junk_filter_released: "junk_filter_set_aside",
      junk_filter_version_withdrawn: "junk_filter_version_adopted",
      picture_kind_released: "picture_kind_set_aside",
      picture_kind_version_withdrawn: "picture_kind_version_adopted",
      candidate_merge_withdrawn: "candidate_auto_merged",
    });
    for (const [withdrawal, applied] of Object.entries(WITHDRAWAL_OF)) {
      expect(AUTONOMY_EVENT_KINDS).toContain(withdrawal);
      expect(AUTONOMY_EVENT_KINDS).toContain(applied);
    }
  });

  it.each(Object.entries(WITHDRAWAL_OF))(
    "%s marks the matching %s",
    async (withdrawal, applied) => {
      await recordAutonomyEvent({ ...base, action: withdrawal as AutonomyEventKind });
      expect(hoisted.ledger.append).toHaveBeenCalledOnce();
      expect(hoisted.ledger.markReversed).toHaveBeenCalledWith(
        withdrawal,
        applied,
        "drones",
        "d1/c1",
      );
    },
  );

  it("does nothing extra for an applied event", async () => {
    await recordAutonomyEvent({ ...base, action: "alias_auto_applied" });
    expect(hoisted.ledger.markReversed).not.toHaveBeenCalled();
  });

  it("does not link when the withdrawal itself was not recorded", async () => {
    hoisted.ledger.append.mockRejectedValueOnce(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await recordAutonomyEvent({ ...base, action: "alias_auto_unapplied" });
    expect(hoisted.ledger.markReversed).not.toHaveBeenCalled();
  });

  it("does not link when the store returned no row for the withdrawal", async () => {
    hoisted.ledger.append.mockResolvedValueOnce(null);
    await expect(
      recordAutonomyEvent({ ...base, action: "merge_auto_unapplied" }),
    ).resolves.toBeNull();
    expect(hoisted.ledger.markReversed).not.toHaveBeenCalled();
  });

  it("logs and carries on when the link cannot be written", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    hoisted.ledger.markReversed.mockRejectedValueOnce(new Error("down"));
    await expect(recordAutonomyEvent({ ...base, action: "correction_unapplied" })).resolves.toBe(
      "e1",
    );
    expect(error).toHaveBeenCalled();
  });
});

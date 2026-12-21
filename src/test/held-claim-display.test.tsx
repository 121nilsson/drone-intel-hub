// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ClaimVerification, SpecClaim } from "@/entities/drone/types";
import { check } from "@/entities/drone/verification-check";
import { conclude } from "@/entities/drone/verification-claim";
import { applyHeldSet } from "@/entities/drone/verification-held";
import {
  PASS_PATH_INFO,
  PASS_PATH_RULES,
  type PassPathRule,
} from "@/entities/drone/verifier-paths";
import { ClaimChip } from "@/features/dossier/claim-chip";
import { checkMark } from "@/features/dossier/provenance-labels";
import { VerificationPanel } from "@/features/dossier/verification-panel";

/**
 * A claim whose identity check passed by a held path is unconfirmed, and the dossier says why:
 * on the chip, in the check's mark and in the verification panel. A claim verified by a path names
 * the path.
 */

const NO_SOURCES: never[] = [];
vi.mock("@/shared/infra/use-services", () => ({
  useSources: () => NO_SOURCES,
}));

afterEach(cleanup);

const AT = "2026-12-19T03:00:00.000Z";

function verification(
  rule: PassPathRule,
  opts: { held?: boolean; otherUncertain?: boolean } = {},
): ClaimVerification {
  const checks = [
    check({
      kind: "evidence_span",
      rule: "evidence_span.found",
      verdict: "pass",
      applicable: true,
      detail: "The quote is in the post",
      confidence: 0.9,
      at: AT,
    }),
    check({
      kind: "identity",
      rule,
      verdict: "pass",
      applicable: true,
      detail: "The sentence names the system",
      confidence: 0.6,
      at: AT,
    }),
    check({
      kind: "value_in_quote",
      rule: opts.otherUncertain ? "value_in_quote.figure_missing" : "value_in_quote.figure_stated",
      verdict: opts.otherUncertain ? "uncertain" : "pass",
      applicable: true,
      detail: opts.otherUncertain ? "The figure is not in the quote" : "The figure is in the quote",
      confidence: 0.9,
      at: AT,
    }),
  ];
  const base: ClaimVerification = {
    ...conclude(checks),
    checks,
    independentSources: 1,
    verifierVersion: "deterministic-28",
    at: AT,
  };
  return opts.held ? applyHeldSet(base, new Set([rule])) : base;
}

const claim = (v: ClaimVerification | undefined, over: Partial<SpecClaim> = {}) =>
  ({
    value: "10 kg",
    source: "Defence Feed",
    date: "2026-12-01",
    verification: v,
    ...over,
  }) as SpecClaim;

describe("the claim chip", () => {
  it("names the path and says held on a claim whose path is held", () => {
    const v = verification("identity.post", { held: true });
    expect(v.state).toBe("uncertain");
    render(<ClaimChip claim={claim(v)} onOpen={() => {}} />);
    const mark = screen.getByText("? held · The system the post was last naming");
    expect(mark).toHaveAttribute(
      "title",
      expect.stringContaining("The claim waits for the second reader"),
    );
    expect(screen.queryByText("? uncertain")).not.toBeInTheDocument();
  });

  it("still says another reason when a held claim is also uncertain for one", () => {
    render(
      <ClaimChip
        claim={claim(verification("identity.direct", { held: true, otherUncertain: true }))}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText(/^\? held · Named in the quote/)).toHaveAttribute(
      "title",
      expect.stringContaining("Also: The figure is not in the quote"),
    );
  });

  it("keeps '? uncertain' with its reason for a claim no hold touches", () => {
    render(
      <ClaimChip
        claim={claim(verification("identity.post", { otherUncertain: true }))}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText("? uncertain")).toHaveAttribute(
      "title",
      expect.stringContaining("The figure is not in the quote"),
    );
    expect(screen.queryByText(/held/)).not.toBeInTheDocument();
  });

  it.each(PASS_PATH_RULES)("names %s in the tooltip of a claim verified by it", (rule) => {
    render(<ClaimChip claim={claim(verification(rule))} onOpen={() => {}} />);
    expect(screen.getByRole("button")).toHaveAttribute(
      "title",
      `Open provenance: Defence Feed · verified: ${PASS_PATH_INFO[rule].label}`,
    );
    expect(screen.queryByText(/held|uncertain/)).not.toBeInTheDocument();
  });

  it("shows no machine verdict when an analyst has ruled", () => {
    render(
      <ClaimChip
        claim={claim(verification("identity.post", { held: true }), {
          review: { verdict: "confirmed", by: "analyst", at: AT },
        } as Partial<SpecClaim>)}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText("✓ confirmed")).toBeInTheDocument();
    expect(screen.queryByText(/held/)).not.toBeInTheDocument();
  });
});

describe("the check's mark", () => {
  it("is a ? for a held identity check and a ✓ for the same check not held", () => {
    const held = verification("identity.post", { held: true }).checks.find(
      (c) => c.kind === "identity",
    )!;
    const plain = verification("identity.post").checks.find((c) => c.kind === "identity")!;
    expect(held.verdict).toBe("pass");
    expect(checkMark(held)).toBe("?");
    expect(checkMark(plain)).toBe("✓");
  });
});

describe("the verification panel", () => {
  const identityRow = () => screen.getByText("Evidence names this system").closest("li")!;

  it("reads a held check as held, says why, and that the check itself passed", () => {
    render(<VerificationPanel verification={verification("identity.post", { held: true })} />);
    const row = within(identityRow());
    expect(row.getByText("?")).toBeInTheDocument();
    expect(row.queryByText("✓")).not.toBeInTheDocument();
    expect(
      row.getByText(
        /Held: this check itself passed, but constructed errors pass this path too often on real posts, so the claim is unconfirmed and waits for the second reader/,
      ),
    ).toBeInTheDocument();
    expect(row.getByText(/Passed by: The system the post was last naming/)).toBeInTheDocument();
    expect(screen.getByText("uncertain")).toBeInTheDocument();
    expect(screen.getByText("path held")).toBeInTheDocument();
  });

  it.each(PASS_PATH_RULES)("names the path of a claim verified by %s, with no hold", (rule) => {
    render(<VerificationPanel verification={verification(rule)} />);
    const row = within(identityRow());
    expect(row.getByText("✓")).toBeInTheDocument();
    expect(
      row.getByText(`Passed by: ${PASS_PATH_INFO[rule].label}. ${PASS_PATH_INFO[rule].meaning}`),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Held:/)).not.toBeInTheDocument();
    expect(screen.queryByText("path held")).not.toBeInTheDocument();
  });
});

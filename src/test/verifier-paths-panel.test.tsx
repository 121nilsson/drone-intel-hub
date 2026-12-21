// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  PASS_PATH_INFO,
  PASS_PATH_RULES,
  PATH_KIND_LABELS,
  pathKindLabel,
  type PassPathRule,
} from "@/entities/drone/verifier-paths";
import type {
  PathMeasurement,
  PathVerdict,
  VerifierPathRow,
  VerifierPathsStatus,
} from "@/shared/contracts/verifier-paths";
import {
  fetchVerifierPaths,
  undoVerifierPathHold,
} from "@/shared/infra/verification/verifier-paths.functions";
import { aimedKinds } from "@/shared/infra/evaluation/verifier-path-measure";
import { VerifierPathsPanel } from "@/features/autonomy/verifier-paths-panel";

/**
 * The "Verifier paths" panel on the Autonomy page: each status a path can be in, a held path and
 * its Release action, and the numbers shown next to the cases behind them.
 */

vi.mock("@/shared/infra/verification/verifier-paths.functions", () => ({
  fetchVerifierPaths: vi.fn(),
  undoVerifierPathHold: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const fetchPaths = vi.mocked(fetchVerifierPaths);
const undo = vi.mocked(undoVerifierPathHold);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const VERSION = "deterministic-28";

const measurement = (
  rule: PassPathRule,
  verdict: PathVerdict,
  posts: number,
  leaks: number,
  bound: number,
  over: Partial<PathMeasurement> = {},
): PathMeasurement => ({
  version: VERSION,
  rule,
  posts,
  leaks,
  rate: posts ? leaks / posts : 0,
  bound,
  verdict,
  kinds: {},
  counted: verdict === "nothing_counts" ? [] : ["post_invented_opener"],
  ...over,
});

const row = (rule: PassPathRule, over: Partial<VerifierPathRow> = {}): VerifierPathRow => ({
  rule,
  label: PASS_PATH_INFO[rule].label,
  meaning: PASS_PATH_INFO[rule].meaning,
  standing: { kind: "passing" },
  ownerReleased: false,
  look: {
    measurement: null,
    current: false,
    measuredAt: null,
    look: "not_measured",
    usablePosts: null,
    lookedAt: null,
  },
  aimedKinds: aimedKinds(rule).map((name, i) => ({ name, knownLeak: i % 2 === 1 })),
  nothingCounts: false,
  claims: { onPath: 0, verified: 0, held: 0 },
  audit: { answered: 0, errors: 0, cannotTell: 0, upperBound: 1 },
  ...over,
});

const measured = (m: PathMeasurement) => ({
  measurement: m,
  current: true,
  measuredAt: "2026-12-19T02:53:00.000Z",
  look: "measured" as const,
  usablePosts: null,
  lookedAt: "2026-12-19T02:53:00.000Z",
});

const statusOf = (
  over: Partial<VerifierPathsStatus> = {},
  rows: Partial<Record<PassPathRule, VerifierPathRow>> = {},
): VerifierPathsStatus => ({
  available: true,
  version: VERSION,
  switchOn: true,
  budget: 0.05,
  confidence: 0.95,
  minPosts: 60,
  maxPosts: 100,
  measuredAgainst: "Constructed errors built on real posts.",
  steers: "A path proven over the budget is held.",
  paths: PASS_PATH_RULES.map((r) => rows[r] ?? row(r)),
  claimsWithoutRule: 0,
  claimsWithVerdict: 0,
  auditAvailable: true,
  lastRunAt: "2026-12-19T02:53:00.000Z",
  ...over,
});

const open = async (status: VerifierPathsStatus) => {
  fetchPaths.mockResolvedValue(status);
  render(<VerifierPathsPanel />);
  // The summary table is always there; each path's detail opens below it.
  const detail = await screen.findByRole("button", { name: /Each path in detail/ });
  if (detail.getAttribute("aria-expanded") === "false") fireEvent.click(detail);
  await screen.findByRole("list");
};

const block = (rule: PassPathRule) =>
  screen.getByRole("listitem", { name: PASS_PATH_INFO[rule].label });

describe("Verifier paths panel", () => {
  it("shows a path within budget with its count, bound and the budget", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.direct": row("identity.direct", {
            look: measured(measurement("identity.direct", "within", 62, 0, 0.047)),
            claims: { onPath: 40, verified: 38, held: 0 },
          }),
        },
      ),
    );
    const b = within(block("identity.direct"));
    expect(b.getByText("Within budget")).toBeInTheDocument();
    expect(b.getByText("Passing")).toBeInTheDocument();
    expect(b.getByText(/passed on 0 of 62 real posts \(0\.0%\)/)).toBeInTheDocument();
    expect(
      b.getByText(/Upper bound 4\.7% \(one-sided 95%\), against a 5% budget/),
    ).toBeInTheDocument();
    expect(b.getByText(/Measured 2026-12-19 02:53 under deterministic-28/)).toBeInTheDocument();
    expect(b.getByText(/Decides 38 claims now/)).toBeInTheDocument();
    expect(
      b.getByText(/40 claims pass the identity check by this path, 0 of them held/),
    ).toBeInTheDocument();
  });

  it("says what each kind of constructed error is and whether it counts", async () => {
    const kinds = aimedKinds("identity.post");
    await open(
      statusOf(
        {},
        {
          "identity.post": row("identity.post", {
            look: measured(
              measurement("identity.post", "within", 70, 0, 0.04, {
                kinds: Object.fromEntries(
                  kinds.map((k, i) => [
                    k,
                    { built: 66, leaked: i === 1 ? 9 : 0, counts: i !== 1, knownLeak: i === 1 },
                  ]),
                ),
              }),
            ),
          }),
        },
      ),
    );
    const table = within(
      screen.getByRole("table", {
        name: "Kinds of constructed error aimed at \u201cThe system the post was last naming\u201d",
      }),
    );
    expect(table.getByText(pathKindLabel(kinds[0]!))).toBeInTheDocument();
    const leaking = table.getByText(pathKindLabel(kinds[1]!)).closest("tr") as HTMLElement;
    expect(leaking).toHaveTextContent("66 posts");
    expect(leaking).toHaveTextContent("9 posts");
    expect(leaking).toHaveTextContent("already known");
    expect(leaking).toHaveTextContent("shown, does not count");
    const counting = table.getByText(pathKindLabel(kinds[0]!)).closest("tr") as HTMLElement;
    expect(counting).toHaveTextContent("counts");
    expect(counting).not.toHaveTextContent("already known");
  });

  it("marks a measurement over budget", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.post": row("identity.post", {
            look: measured(measurement("identity.post", "over", 60, 7, 0.21)),
          }),
        },
      ),
    );
    const b = within(block("identity.post"));
    expect(b.getByText("Over budget")).toBeInTheDocument();
    expect(b.getByText(/passed on 7 of 60 real posts \(11\.7%\)/)).toBeInTheDocument();
    expect(b.getByText(/Upper bound 21\.0%/)).toBeInTheDocument();
  });

  it("says a bound above the budget with too few errors to prove it is not proven either way", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.anchor": row("identity.anchor", {
            look: measured(measurement("identity.anchor", "unproven", 61, 2, 0.1)),
          }),
        },
      ),
    );
    const b = within(block("identity.anchor"));
    expect(b.getByText("Not proven either way")).toBeInTheDocument();
    expect(b.getByText(/so this measurement holds nothing/)).toBeInTheDocument();
  });

  it("says in words that a path whose every kind is a known leak cannot be held", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.antecedent": row("identity.antecedent", {
            nothingCounts: true,
            aimedKinds: aimedKinds("identity.antecedent").map((name) => ({
              name,
              knownLeak: true,
            })),
            look: measured(measurement("identity.antecedent", "nothing_counts", 80, 0, 1)),
          }),
        },
      ),
    );
    const b = within(block("identity.antecedent"));
    expect(b.getByText("Nothing counts")).toBeInTheDocument();
    expect(
      b.getByText(
        /one the test suite already knows the path lets through.*no measurement of this path can hold it/,
      ),
    ).toBeInTheDocument();
    expect(b.getByText(/Steers nothing/)).toBeInTheDocument();
    // No "passed on 0 of 80" line that would read as a clean record.
    expect(b.queryByText(/Constructed errors that count passed/)).not.toBeInTheDocument();
  });

  it("says too few to tell with the usable posts the last run found and the 60 needed", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.anchor": row("identity.anchor", {
            look: {
              measurement: null,
              current: false,
              measuredAt: null,
              look: "too_few",
              usablePosts: 41,
              lookedAt: "2026-12-19T02:53:00.000Z",
            },
          }),
        },
      ),
    );
    const b = within(block("identity.anchor"));
    expect(b.getByText("Too few to tell")).toBeInTheDocument();
    expect(b.getByText(/found 41 usable posts for this path; 60 are needed/)).toBeInTheDocument();
  });

  it("says not measured under this version, and still shows an earlier measurement", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.direct": row("identity.direct", {
            look: {
              measurement: measurement("identity.direct", "within", 90, 1, 0.045, {
                version: "deterministic-27",
              }),
              current: false,
              measuredAt: "2026-12-10T02:53:00.000Z",
              look: "not_measured",
              usablePosts: null,
              lookedAt: null,
            },
          }),
        },
      ),
    );
    const b = within(block("identity.direct"));
    expect(b.getByText("Not measured under this version yet")).toBeInTheDocument();
    expect(b.getByText(/Earlier measurement, under deterministic-27/)).toBeInTheDocument();
    expect(b.getByText(/passed on 1 of 90 real posts/)).toBeInTheDocument();
  });

  it("shows no percentage under 20 posts", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.post": row("identity.post", {
            look: measured(measurement("identity.post", "unproven", 12, 1, 0.3)),
          }),
        },
      ),
    );
    const b = within(block("identity.post"));
    expect(b.getByText(/passed on 1 of 12 real posts\./)).toBeInTheDocument();
    expect(b.getByText(/No percentage under 20 posts/)).toBeInTheDocument();
    expect(block("identity.post")).not.toHaveTextContent("%");
  });

  it("shows the audit with its count, and says so when a path has no audited claim", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.direct": row("identity.direct", {
            audit: { answered: 24, errors: 1, cannotTell: 2, upperBound: 0.17 },
          }),
          "identity.anchor": row("identity.anchor", {
            audit: { answered: 5, errors: 0, cannotTell: 0, upperBound: 0.45 },
          }),
        },
      ),
    );
    expect(
      within(block("identity.direct")).getByText(
        /24 audited claims of this path with an answer: 23 right, 1 wrong, 2 could not be told\. Upper bound of the error rate 17\.0%/,
      ),
    ).toBeInTheDocument();
    expect(
      within(block("identity.anchor")).getByText(
        /5 audited claims.*Too few answers to bound \(20 needed\)/,
      ),
    ).toBeInTheDocument();
    expect(
      within(block("identity.post")).getByText("No audited claim of this path yet."),
    ).toBeInTheDocument();
  });

  it("says the audit could not be read, instead of that no claim was audited", async () => {
    await open(statusOf({ auditAvailable: false }));
    expect(
      within(block("identity.direct")).getByText("The audit could not be read."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No audited claim of this path yet.")).not.toBeInTheDocument();
  });

  it("says how many machine claims carry no rule, which a hold cannot reach", async () => {
    await open(statusOf({ claimsWithoutRule: 312, claimsWithVerdict: 9000 }));
    expect(
      screen.getByText(/312 of 9000 machine claims with a verdict carry no rule/),
    ).toBeInTheDocument();
    expect(screen.getByText(/the hourly run has not reached yet/)).toBeInTheDocument();
  });

  it("says so when nothing has been measured, and still lists the four paths", async () => {
    await open(statusOf({ lastRunAt: null }));
    expect(screen.getByText(/Nothing measured yet/)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getAllByText("Not measured under this version yet")).toHaveLength(4);
  });

  it("says what the off switch means", async () => {
    await open(statusOf({ switchOn: false }));
    expect(screen.getByRole("status")).toHaveTextContent(
      /verifier_path_brake is off\. Nothing is measured, held or released, and no held marker stands/,
    );
  });

  it("shows a storage failure and a missing database, never an empty panel", async () => {
    fetchPaths.mockRejectedValue(new Error("connection refused"));
    const { unmount } = render(<VerifierPathsPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the verifier paths (connection refused)",
    );
    unmount();
    fetchPaths.mockResolvedValue(statusOf({ available: false, reason: "no database configured" }));
    render(<VerifierPathsPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "cannot be read here (no database configured)",
    );
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  describe("a held path", () => {
    const heldStatus = () =>
      statusOf(
        {},
        {
          "identity.post": row("identity.post", {
            standing: {
              kind: "held",
              since: "2026-12-19T03:00:00.000Z",
              version: VERSION,
              measurementId: "m1",
              posts: 60,
              leaks: 8,
              bound: 0.24,
              claimsAtHold: 120,
            },
            look: measured(measurement("identity.post", "over", 60, 8, 0.24)),
            claims: { onPath: 130, verified: 10, held: 120 },
          }),
        },
      );

    it("says since when, under which version and by which measurement", async () => {
      await open(heldStatus());
      const b = within(block("identity.post"));
      expect(b.getByText("Held since 2026-12-19 03:00")).toBeInTheDocument();
      expect(
        b.getByText(
          /under deterministic-28, by a measurement in which constructed errors passed on 8 of 60 real posts \(upper bound 24%\)/,
        ),
      ).toBeInTheDocument();
      expect(
        b.getByText(/120 claims turned uncertain when it was held and go to the second reader/),
      ).toBeInTheDocument();
      expect(b.getByRole("button", { name: "Release" })).toBeInTheDocument();
      // A passing path has no Release action.
      expect(
        within(block("identity.direct")).queryByRole("button", { name: "Release" }),
      ).not.toBeInTheDocument();
    });

    it("asks before releasing, then calls the function and shows the path as passing", async () => {
      fetchPaths.mockResolvedValueOnce(heldStatus());
      undo.mockResolvedValue({ released: true, reason: "released" });
      render(<VerifierPathsPanel />);
      await screen.findByRole("list");
      fireEvent.click(screen.getByRole("button", { name: "Release" }));
      expect(undo).not.toHaveBeenCalled();
      // The label is set in quotes inside the sentence, so the whole sentence is read as one.
      const ask = screen.getByRole("button", { name: "Confirm release" }).previousElementSibling!;
      expect(ask).toHaveTextContent(
        "Release this path (\u201cThe system the post was last naming\u201d)? The hold comes off at the next hourly run and each claim gets back the verdict its checks give. The path is not held again under deterministic-28.",
      );
      fetchPaths.mockResolvedValue(statusOf());
      fireEvent.click(screen.getByRole("button", { name: "Confirm release" }));
      await waitFor(() => expect(undo).toHaveBeenCalledWith({ data: { rule: "identity.post" } }));
      await waitFor(() => expect(fetchPaths).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Release" })).not.toBeInTheDocument(),
      );
      expect(within(block("identity.post")).getByText("Passing")).toBeInTheDocument();
    });

    it("cancels without calling anything", async () => {
      await open(heldStatus());
      fireEvent.click(screen.getByRole("button", { name: "Release" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("button", { name: "Release" })).toBeInTheDocument();
      expect(undo).not.toHaveBeenCalled();
    });

    it("shows the error when the release fails and keeps the path held", async () => {
      await open(heldStatus());
      undo.mockRejectedValue(new Error("database is down"));
      fireEvent.click(screen.getByRole("button", { name: "Release" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm release" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Not released: database is down");
      expect(
        within(block("identity.post")).getByText("Held since 2026-12-19 03:00"),
      ).toBeInTheDocument();
    });

    it("shows the reason when the server did not release", async () => {
      await open(heldStatus());
      undo.mockResolvedValue({ released: false, reason: "the release could not be recorded" });
      fireEvent.click(screen.getByRole("button", { name: "Release" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm release" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Not released: the release could not be recorded.",
      );
    });

    it("says the hold is kept but applies nothing while the switch is off", async () => {
      await open({ ...heldStatus(), switchOn: false });
      expect(
        within(block("identity.post")).getByText(/The switch is off, so no marker stands now/),
      ).toBeInTheDocument();
    });
  });
});

describe("what the text under the tag says about the hold", () => {
  const heldRow = (rule: PassPathRule, m: PathMeasurement) =>
    row(rule, {
      standing: {
        kind: "held",
        since: "2026-12-18T03:00:00.000Z",
        version: "deterministic-27",
        measurementId: "m1",
        posts: 60,
        leaks: 8,
        bound: 0.24,
        claimsAtHold: 12,
      },
      look: measured(m),
    });
  const STAYS =
    "The hold stays until a later verifier version measures within budget or the owner releases it.";

  it("never says nothing is held for a path held under an earlier version and not over budget now", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.post": heldRow(
            "identity.post",
            measurement("identity.post", "unproven", 61, 2, 0.1),
          ),
          "identity.direct": {
            ...heldRow(
              "identity.direct",
              measurement("identity.direct", "nothing_counts", 80, 0, 1),
            ),
            nothingCounts: true,
          },
        },
      ),
    );
    for (const rule of ["identity.post", "identity.direct"] as const) {
      const b = block(rule);
      expect(within(b).getByText("Held")).toBeInTheDocument();
      expect(within(b).getByText(STAYS)).toBeInTheDocument();
      expect(b).not.toHaveTextContent(/Nothing is held|cannot be held|steers nothing/i);
    }
    expect(block("identity.post")).toHaveTextContent("so this measurement holds nothing");
  });

  it("says a held path within budget under a later version is released at the next nightly run", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.post": heldRow(
            "identity.post",
            measurement("identity.post", "within", 70, 0, 0.04),
          ),
        },
      ),
    );
    expect(block("identity.post")).toHaveTextContent(
      "the hold made under an earlier verifier version ends at the next nightly run",
    );
  });

  it("says an over-budget path that is held is held", async () => {
    await open(
      statusOf(
        {},
        {
          "identity.post": heldRow(
            "identity.post",
            measurement("identity.post", "over", 60, 8, 0.24),
          ),
        },
      ),
    );
    expect(block("identity.post")).toHaveTextContent("The path is held.");
    expect(block("identity.post")).toHaveTextContent(STAYS);
  });

  const overRow = (over: Partial<VerifierPathRow> = {}) =>
    row("identity.post", {
      look: measured(measurement("identity.post", "over", 60, 8, 0.24)),
      ...over,
    });

  it("says an over-budget path that is not held yet waits for its turn", async () => {
    await open(statusOf({}, { "identity.post": overRow() }));
    const b = block("identity.post");
    expect(within(b).getByText("Passing")).toBeInTheDocument();
    expect(b).toHaveTextContent(
      "It is held at the next nightly run: one path is held a night, so another path over budget may be ahead of it.",
    );
    expect(b).not.toHaveTextContent("The path is held.");
  });

  it("says an over-budget path the owner released is not held again under this version", async () => {
    await open(statusOf({}, { "identity.post": overRow({ ownerReleased: true }) }));
    expect(block("identity.post")).toHaveTextContent(
      "The owner released it under deterministic-28, so it is not held again under this version.",
    );
    expect(block("identity.post")).not.toHaveTextContent("held at the next nightly run");
  });

  it("says nothing is held while the switch is off", async () => {
    await open(statusOf({ switchOn: false }, { "identity.post": overRow() }));
    expect(block("identity.post")).toHaveTextContent("The switch is off, so nothing is held now.");
    expect(block("identity.post")).not.toHaveTextContent("held at the next nightly run");
  });
});

describe("Labels of the mutation kinds", () => {
  it("has a plain label for every kind aimed at a path", () => {
    for (const rule of PASS_PATH_RULES)
      for (const kind of aimedKinds(rule)) {
        expect(PATH_KIND_LABELS[kind], `${kind} has no label`).toBeTruthy();
        expect(pathKindLabel(kind)).not.toBe(kind);
      }
  });

  it("falls back to the raw kind for one it does not know", () => {
    expect(pathKindLabel("some_future_kind")).toBe("some_future_kind");
  });
});

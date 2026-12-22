// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  bounded,
  empty,
  chart,
  day,
  point,
  bucket,
  wilson,
  type Query,
  type Form,
} from "@/entities/analytics/charts";
import { correlation, ranks, forecast, anomalies } from "@/entities/analytics/statistics";
import { ChartPanel } from "@/shared/ui/charts/chart-panel";
import { Plot } from "@/shared/ui/charts/plot";
import { csv } from "@/shared/ui/charts/export";
import { survival } from "@/shared/infra/analytics/evidence";
import { concurrency, infrastructure } from "@/shared/infra/analytics/infrastructure";
import { models, traces } from "@/shared/infra/analytics/models";
import { fields } from "@/entities/analytics/catalog";
import { evaluation, pairedChecks } from "@/shared/infra/analytics/evaluation";
import { gradedDigest } from "@/shared/infra/evaluation/probe-grade";
import { reporting } from "@/shared/infra/analytics/reporting";
import { quotaPace } from "@/shared/infra/analytics/resources.server";
import { gradesOf, sampleAnalytics } from "@/shared/infra/analytics/sampler.server";
import { parseFeedSearchParams, toFeedSearch, fromFeedParams } from "@/features/dispatches/filters";
import type { Drone } from "@/entities/drone/types";
import type { Send, EventRow } from "@/shared/contracts/analytics";
import type { RawDispatch } from "@/entities/dispatch/types";
const q: Query = { section: 0, start: 10, end: 50, resolution: "day", filter: "", metric: "" };
const send: Send = {
  at: 1,
  provider: "a",
  model: "m",
  purpose: "read",
  kind: "first",
  duration: 100,
  input: 40,
  output: 60,
  weighted: 100,
  key: "key",
  ordinal: 0,
  band: "small",
  funded: false,
  outcome: "success",
};

describe("Analytics contracts", () => {
  it("uses UTC Monday boundaries and retains the feed date", () => {
    expect(bucket(Date.parse("2026-03-01T22:00:00Z"), "week")).toBe("2026-02-23");
    const raw = { day: "2026-03-01", status: "pending" };
    expect(toFeedSearch(fromFeedParams(parseFeedSearchParams(raw)))).toEqual(raw);
    expect(parseFeedSearchParams({ day: "bad" })).toEqual({});
  });
  it("preserves the reporting denominator and omits blank stubs from text lengths", () => {
    const data = reporting(q, [
      { createdAt: "2026-01-02", text: "x" },
      { createdAt: "2026-01-02", text: "", status: "duplicate" },
    ] as RawDispatch[]);
    expect(data[5]!.points).toHaveLength(1);
    expect(data[7]!.points[0]).toMatchObject({ value: 50, n: 2 });
  });
  it("censors a later reversal and excludes heartbeats", () => {
    const e: EventRow = {
      at: 0,
      action: "merge_auto_applied",
      actor: "system",
      undo: day,
      version: null,
      reason: "",
      counts: null,
    };
    const a = survival(
      [
        e,
        { ...e, undo: 3 * day },
        { ...e, action: "verification_run" },
        // Nobody could have taken it back, so its standing says nothing.
        { ...e, undo: null, reversible: false },
      ],
      2 * day,
    );
    expect(a.map((v) => [v.value, v.n])).toEqual([
      [100, 2],
      [50, 2],
      [50, 1],
    ]);
  });
  it("clips concurrent jobs, merges ties and excludes interrupted durations", () => {
    const job = { at: 0, duration: 20, task: "a", trigger: "manual", status: "ok" };
    expect(
      concurrency([job, { ...job, at: 20 }, { ...job, at: 19, status: "interrupted" }], q).map(
        (v) => v.value,
      ),
    ).toEqual([1, 1, 0]);
  });
  it("reports the correct reset even with zero daily allowance", () => {
    const resets = { nextDay: "2026-03-03T00:00:00Z", nextWeek: "2026-03-09T00:00:00Z" };
    const now = Date.parse("2026-03-02T18:00:00Z");
    expect(quotaPace(resets, now, 0, 0, true)).toContain(
      "2026-03-09T00:00 UTC · weekly quota exhausted",
    );
    expect(quotaPace(resets, now, 100, 0, false)).toContain(
      "2026-03-03T00:00 UTC · daily limit reached",
    );
  });
  it("uses the last measured dump and omits unavailable sizes", () => {
    const failed = { status: "failed", at: 3, bytes: null };
    expect(infrastructure(q, [], [failed], [], [])[6]!.points).toEqual([]);
    expect(
      infrastructure(q, [], [failed, { status: "ok", at: 2, bytes: 1048576 }], [], [])[6]!.points[0]
        ?.value,
    ).toBe(1);
  });
  it("uses only metered successes and links retries across providers in ordinal order", () => {
    const retry = { ...send, ordinal: 1, kind: "retry", outcome: "timeout" };
    const fallback = {
      ...send,
      ordinal: 2,
      provider: "other",
      kind: "fallback",
      outcome: "pending",
    };
    expect(traces([fallback, retry, send, { ...send, key: null }]).map((v) => v.series)).toContain(
      "Last seen · pending",
    );
    expect(traces([retry])[0]?.label).toBe("Missing send");
    expect(models(q, [send, { ...send, input: null }], "")[2]!.points[0]?.value).toBe(10000);
  });
  it("compares only identical check digests and keeps the last grade", () => {
    const a = {
      version: "one",
      at: 1,
      digest: "same",
      family: "identity",
      result: "ok",
      score: null,
    };
    expect(pairedChecks([a, { ...a, version: "two", digest: "new" }]).points).toEqual([]);
    expect(
      pairedChecks([
        a,
        { ...a, version: "two", at: 2 },
        { ...a, version: "two", at: 3, result: "wrong" },
      ]).points[0],
    ).toMatchObject({ n: 1, x: 100, value: 0 });
  });
  it("does not sample when switched off", async () => {
    vi.stubEnv("ANALYTICS_HISTORY", "off");
    try {
      expect(await sampleAnalytics()).toEqual({ ran: false, reason: "Analytics history off" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("rejects missing and ambiguous grades without storing source text", () => {
    const c = { id: "stable", source: "private", value: "1" };
    const data = gradesOf([
      {
        id: "a",
        specs: [
          {
            key: "one",
            label: "One",
            claims: [{}, c, { ...c, value: "2" }, { ...c, id: "other" }],
          },
        ],
      },
    ] as unknown as Drone[]);
    expect(data.skipped).toBe(3);
    expect(Object.values(data.grades)).toEqual(["unverified"]);
    expect(JSON.stringify(data)).not.toContain("private");
  });
  it("distinguishes changes in the full quote and source units", () => {
    const snapshot = (end: string, sourceUnit: string) =>
      gradesOf([
        {
          id: "a",
          specs: [
            {
              key: "distance",
              label: "Distance",
              claims: [{ id: "one", value: "1", sourceUnit, evidence: "a".repeat(90) + end }],
            },
          ],
        },
      ] as unknown as Drone[]).grades;
    expect(snapshot("b", "km")).not.toEqual(snapshot("a", "km"));
    expect(snapshot("a", "m")).not.toEqual(snapshot("a", "km"));
  });
  it("excludes undecided controls from interval denominators", () => {
    const entry = { asked: 100, supported: 1, unsupported: 1, uncertain: 98 };
    const result = evaluation([], [], {
      summary: entry,
      wrongSystem: entry,
      trueControls: { asked: 100, supported: 1, falseObjections: 1, missed: 98 },
    } as unknown as Parameters<typeof evaluation>[2])[6]!;
    expect(result.points.map((p) => [p.value, p.n])).toEqual([
      [50, 2],
      [50, 2],
      [50, 2],
    ]);
    expect(result.basis).toContain("294 undecided");
  });
  it("sets pipeline versions beside each other on checks graded alike only", () => {
    const check = { at: 1, family: "range", result: "ok", score: null };
    const entry = { asked: 0, supported: 0, unsupported: 0, uncertain: 0 };
    const matrix = evaluation(
      [],
      [
        { ...check, version: "one", digest: "a" },
        { ...check, version: "two", digest: gradedDigest("a") },
      ],
      {
        summary: entry,
        wrongSystem: entry,
        trueControls: { asked: 0, supported: 0, falseObjections: 0, missed: 0 },
      } as unknown as Parameters<typeof evaluation>[2],
    )[3]!;
    expect(matrix.points.map((p) => p.label)).toEqual(["two"]);
  });
  it("treats missing country codes as unknown", () => {
    expect(
      ["??", "-", "US"].map(
        (origin) => fields({ origin, aliases: [], specs: [] } as unknown as Drone)[0],
      ),
    ).toEqual([false, false, true]);
  });
  it("preserves the hour and bounds projected percentages", () => {
    const points = Array.from({ length: 5 }, (_, i) => point("2026-03-01T0" + i, 80 + i * 5));
    expect(forecast(points, 7, 100)[0]).toMatchObject({
      label: "2026-03-02T04",
      value: 100,
      high: 100,
    });
  });
  it("keeps the fastest model in a crowded ranking", () => {
    const c = chart(
      47,
      "Ranking",
      "race",
      "ms",
      "Latency",
      Array.from("ABCDEFGHIJKL", (key, i) => point("2026-01-01", i + 1, key + "model")),
      true,
    );
    const svg = renderToStaticMarkup(<ChartPanel chart={c} />)
      .split("<svg")
      .at(-1)!
      .split("</svg>")[0];
    expect(svg).toContain("Amodel");
    expect(svg).not.toContain("Lmodel");
  });
  it("redacts URL labels and protects spreadsheet cells, including leading space", () => {
    const c = chart(1, "title", "bar", "posts", "basis", [
      point("web:https://example.invalid", 1, " =cmd()"),
      point("missing", NaN),
    ]);
    const data = bounded({ ...empty(), charts: [c] });
    expect(data.charts[0]!.points).toHaveLength(1);
    expect(csv(c)).not.toContain("example.invalid");
    expect(csv(c)).toContain("' =cmd()");
  });
  it("keeps the latest timeline events in time order when there are too many", () => {
    const events = Array.from({ length: 150 }, (_, i) => ({ at: 150 - i, label: "e" + i }));
    const data = bounded({ ...empty(), events });
    expect(data.events).toHaveLength(100);
    expect(data.events[0]!.at).toBe(51);
    expect(data.events.at(-1)!.at).toBe(150);
  });
  it("aligns lagged observations, averages tied ranks and rejects constant series", () => {
    const a = [1, 2, 2, 4, 5].map((v, i) => point("2026-01-0" + (i + 1), v));
    expect(ranks([4, 4, 2])).toEqual([2.5, 2.5, 1]);
    expect(correlation(a, a, 0, true).r).toBeCloseTo(1);
    expect(correlation(a, a, 1, false).pairs).toHaveLength(4);
    expect(
      correlation(
        a,
        a.map((p) => ({ ...p, value: 1 })),
        0,
        false,
      ).r,
    ).toBeNull();
    expect(forecast(a)[0]?.value).toBe(6);
    expect(anomalies(a)).toEqual([]);
    expect(wilson("test", 5, 10).low).toBeCloseTo(23.66, 1);
  });
  it("fits hourly labels and the last observation inside a phone panel after resize", () => {
    let resize: (width: number) => void;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(notify: (entries: { contentRect: { width: number } }[]) => void) {
          resize = (width) => notify([{ contentRect: { width } }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const points = Array.from({ length: 24 }, (_, i) =>
        point("2026-12-01T" + String(i).padStart(2, "0"), i + 1),
      );
      const { container, unmount } = render(
        <Plot
          chart={chart(1, "Activity", "line", "count", "sample", points, true)}
          pick={() => {}}
        />,
      );
      for (const width of [280, 430, 584]) {
        act(() => resize(width));
        const svg = container.querySelector("svg")!;
        expect(svg.getAttribute("viewBox")).toBe("0 0 " + width + " 242");
        const labels = svg.querySelectorAll('text[y="226"]');
        expect(labels.length).toBeGreaterThan(1);
        let edge = 0;
        for (const label of labels) {
          const x = Number(label.getAttribute("x"));
          const half = label.textContent!.length * 4;
          expect(x - half).toBeGreaterThanOrEqual(edge);
          edge = x + half;
        }
        expect(edge).toBeLessThanOrEqual(width);
        expect(
          Number(svg.querySelector("circle:last-of-type")?.getAttribute("cx")),
        ).toBeGreaterThan(0);
        expect(
          Math.max(
            ...Array.from(svg.querySelectorAll("circle"), (c) => Number(c.getAttribute("cx"))),
          ),
        ).toBe(width - 20);
      }
      unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("renders finite SVGs in every form, including zero and one-day observations", () => {
    const forms: Form[] = [
      "line",
      "area",
      "column",
      "calendar",
      "clock",
      "matrix",
      "bar",
      "box",
      "scatter",
      "stack",
      "graph",
      "pareto",
      "waterfall",
      "flow",
      "survival",
      "race",
      "tree",
      "interval",
      "pair",
      "gantt",
      "bullet",
      "donut",
    ];
    for (const f of forms) {
      const c = chart(
        1,
        "Sample",
        f,
        "units",
        "Test",
        [point(f === "clock" ? "04" : "2026-01-01", 2, "test", { x: 1, low: 1, high: 3 })],
        f === "line",
      );
      const html = renderToStaticMarkup(<Plot chart={c} pick={() => {}} />);
      expect(html, f).not.toMatch(/NaN|Infinity|undefined/);
    }
  });
  it("lets a keyboard user select a data row and navigate to that date", () => {
    const c = chart(1, "Calendar", "calendar", "posts", "Test", [point("2026-02-01", 1)], true);
    render(<ChartPanel chart={c} />);
    fireEvent.click(screen.getByText(/View data/));
    fireEvent.click(screen.getByRole("button", { name: "2026-02-01" }));
    expect(screen.getByRole("link")).toHaveAttribute("href", "/dispatches?day=2026-02-01");
  });
});

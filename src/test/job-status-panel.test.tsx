// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTaskStatus } from "@/shared/infra/evaluation/evaluation.functions";
import type { TaskStatus } from "@/shared/infra/task-runs.server";
import { JobStatusView } from "@/shared/ui/job-status-panel";
import { useJobStatus } from "@/shared/ui/use-job-status";

vi.mock("@/shared/infra/evaluation/evaluation.functions", () => ({
  fetchTaskStatus: vi.fn(),
}));

/** The Jobs panel of the Operations page, with its own reading. */
const JobStatusPanel = () => <JobStatusView status={useJobStatus()} />;

const readJobs = vi.mocked(fetchTaskStatus);
const job: TaskStatus = {
  name: "demo-filing",
  label: "Demo filing",
  every: "Every hour",
  does: "Files demo documents.",
  recentMs: [],
  recentFailures: 0,
};
const recordedJob = {
  ...job,
  last: { status: "ok", trigger: "schedule", startedAt: "2026-01-01T09:00:00.000Z" },
} satisfies TaskStatus;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  readJobs.mockReset();
});

describe("Automation status disclosures", () => {
  it("reports missing run records and leaves current operation unknown", async () => {
    readJobs.mockResolvedValue([job]);
    render(<JobStatusPanel />);

    expect(await screen.findByText("No run records returned")).toBeInTheDocument();
    expect(screen.getByText("Current job status is unknown.")).toBeInTheDocument();
    expect(screen.queryByText(/all running/i)).not.toBeInTheDocument();
  });

  it("reports a skip and preserves the earlier run that did work", async () => {
    const skippedAt = "2026-01-01T10:00:00.000Z";
    readJobs.mockResolvedValue([
      {
        ...recordedJob,
        last: { status: "skipped", trigger: "schedule", startedAt: skippedAt },
        lastWorked: recordedJob.last,
      },
    ]);
    const { container } = render(<JobStatusPanel />);

    expect(await screen.findByText("recorded skipped")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Demo filing/ }));
    expect(screen.getByText("Last recorded run that did work started")).toBeInTheDocument();
    expect(Array.from(container.querySelectorAll("time"), (time) => time.dateTime)).toEqual([
      skippedAt,
      recordedJob.last.startedAt,
    ]);
    expect(screen.getByText("Current job status is unknown.")).toBeInTheDocument();
    expect(screen.queryByText(/all running/i)).not.toBeInTheDocument();
  });

  it("summarises the list and puts jobs that need attention first", async () => {
    const at = "2026-01-01T09:00:00.000Z";
    readJobs.mockResolvedValue([
      { ...recordedJob, name: "fine", label: "Fine job" },
      { ...job, name: "never", label: "Never job" },
      {
        ...job,
        name: "off",
        label: "Off job",
        switch: "autocorrect",
        switchOn: false,
        last: { status: "skipped", trigger: "schedule", startedAt: at },
      },
      {
        ...job,
        name: "broken",
        label: "Broken job",
        last: { status: "failed", trigger: "schedule", startedAt: at, error: "boom" },
      },
      {
        ...job,
        name: "cut",
        label: "Cut job",
        last: { status: "interrupted", trigger: "schedule", startedAt: at },
      },
    ]);
    render(<JobStatusPanel />);

    expect(await screen.findByTestId("job-summary")).toHaveTextContent(
      "5 jobs · 2 failed or cut off in their last run · 1 skipped, switch off · 1 never run",
    );
    const first = within(screen.getByRole("list", { name: "Jobs that need a look" }));
    const label = (row: HTMLElement) => row.querySelector("button span.font-medium")?.textContent;
    expect(first.getAllByRole("listitem").map(label)).toEqual(["Broken job", "Cut job"]);
    // The rest are one fold away, in the order they came.
    fireEvent.click(screen.getByRole("button", { name: /Other jobs/ }));
    const rest = screen.getAllByRole("listitem").map(label).slice(2);
    expect(rest).toEqual(["Fine job", "Never job", "Off job"]);
    expect(screen.getAllByText("switch off")).toHaveLength(1);
  });

  it("keeps the description and the next run behind the details", async () => {
    readJobs.mockResolvedValue([{ ...recordedJob, nextRunAt: "2026-01-01T10:00:00.000Z" }]);
    render(<JobStatusPanel />);

    await screen.findByText("recorded ok");
    expect(screen.queryByText("Files demo documents.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Demo filing/ }));
    expect(screen.getByText("Files demo documents.")).toBeInTheDocument();
    expect(screen.getByText(/Reported next scheduled run/)).toBeInTheDocument();
  });

  it("makes an unavailable initial read visible without inventing run records", async () => {
    readJobs.mockRejectedValue(new Error("demo read failed"));
    render(<JobStatusPanel />);

    expect(await screen.findByText("Job status read unavailable.")).toBeInTheDocument();
    expect(screen.getByText("Current job status is unknown.")).toBeInTheDocument();
    expect(
      screen.queryByText(/last-known|no run records returned|all running/i),
    ).not.toBeInTheDocument();
  });

  it("keeps the original run time as last-known after a failed refresh and recovers on success", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T10:00:00.000Z"));
    readJobs
      .mockResolvedValueOnce([recordedJob])
      .mockRejectedValueOnce(new Error("demo refresh failed"))
      .mockResolvedValueOnce([job]);
    const { container } = render(<JobStatusPanel />);
    await act(async () => {});

    const originalTime = container.querySelector("time")?.dateTime;
    expect(originalTime).toBe(recordedJob.last.startedAt);
    expect(screen.getByText("recorded ok")).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(29_999));
    expect(readJobs).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Job status read unavailable. Showing last-known job records.",
    );
    expect(screen.getByText("recorded ok")).toBeInTheDocument();
    expect(container.querySelector("time")?.dateTime).toBe(originalTime);
    expect(screen.getByText("Current job status is unknown.")).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getByText("No run records returned")).toBeInTheDocument();
    expect(screen.queryByText(/unavailable|last-known|all running/i)).not.toBeInTheDocument();
    expect(container.querySelector("time")).toBeNull();
    expect(screen.getByText("Current job status is unknown.")).toBeInTheDocument();
  });

  it("ignores a late response from before a more recent failed read", async () => {
    vi.useFakeTimers();
    let finishOlder = (_jobs: TaskStatus[]) => {};
    readJobs
      .mockResolvedValueOnce([recordedJob])
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOlder = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error("newer demo refresh failed"));
    render(<JobStatusPanel />);
    await act(async () => {});

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await act(async () => finishOlder([job]));

    expect(screen.getByRole("status")).toHaveTextContent("Showing last-known job records.");
    expect(screen.getByText("recorded ok")).toBeInTheDocument();
    expect(screen.queryByText("No run records returned")).not.toBeInTheDocument();
  });
});

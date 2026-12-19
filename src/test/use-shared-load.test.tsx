// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useShared } from "@/features/autonomy/use-shared-load";

/** One reading per key: both readers see the same answer, a reload or a new source reaches both. */

afterEach(cleanup);

function Reader({ name, fetch }: { name: string; fetch: () => Promise<number> }) {
  const { data, reload } = useShared("test:n", fetch);
  return (
    <button type="button" onClick={reload}>
      {name}:{data ?? "…"}
    </button>
  );
}

describe("useShared", () => {
  it("asks once for two readers and a reload in one reaches the other", async () => {
    let n = 1;
    const fetch = vi.fn(async () => n);
    render(
      <>
        <Reader name="a" fetch={fetch} />
        <Reader name="b" fetch={fetch} />
      </>,
    );
    expect(await screen.findByText("a:1")).toBeInTheDocument();
    expect(screen.getByText("b:1")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    n = 2;
    await act(async () => screen.getByText("a:1").click());
    expect(await screen.findByText("b:2")).toBeInTheDocument();
  });

  it("reads again when the source changes, as services do after hydration", async () => {
    const local = async () => 0;
    const server = async () => 7;
    const { rerender } = render(<Reader name="a" fetch={local} />);
    expect(await screen.findByText("a:0")).toBeInTheDocument();
    rerender(<Reader name="a" fetch={server} />);
    expect(await screen.findByText("a:7")).toBeInTheDocument();
  });
});

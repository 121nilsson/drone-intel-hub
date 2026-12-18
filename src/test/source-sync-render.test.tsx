// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSourceSyncState } from "@/features/sources/use-source-sync-state";
import type { SyncState } from "@/shared/infra/sources/source-sync.functions";
import { fetchingProgress } from "@/shared/infra/ingest/ingest-progress";

afterEach(() => {
  vi.useRealTimers();
});

it("reuses idle polls, refreshes the clock and keeps live heartbeats observable", async () => {
  vi.useFakeTimers();
  const state: SyncState = {
    configured: true,
    lastSync: null,
    progress: null,
    cooldownUntil: null,
  };
  const read = vi.fn(async () => structuredClone(state));
  const { result, unmount } = renderHook(() => useSourceSyncState(read));
  const tick = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  await tick(0);
  const idle = result.current[0];
  expect(idle).toEqual(state);
  await tick(57_000);
  expect(result.current[0]).toBe(idle);
  await tick(3000);
  expect(result.current[0]).not.toBe(idle);
  state.cooldownUntil = new Date(Date.now() + 30_000).toISOString();
  await tick(3000);
  expect(result.current[0]?.cooldownUntil).toBe(state.cooldownUntil);
  state.progress = fetchingProgress("Example", 1, 1);
  await tick(3000);
  const live = result.current[0];
  expect(live?.progress).toEqual(state.progress);
  await tick(3000);
  expect(result.current[0]).not.toBe(live);
  state.progress = null;
  await tick(3000);
  expect(result.current[0]?.progress).toBeNull();
  unmount();
  read.mockClear();
  await tick(3000);
  expect(read).not.toHaveBeenCalled();
});

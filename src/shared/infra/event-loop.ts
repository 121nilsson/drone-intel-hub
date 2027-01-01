/**
 * Lets timers and requests that wait run before the caller goes on. `await` alone does not: it only
 * queues a microtask, so a loop of awaited calls that never touch the network or a timer holds the
 * process from start to end. On the server that is worse than slow: /health gets no answer, and
 * after three misses scripts/healthcheck.mjs kills the process with every job in it. A loop that
 * reads many texts calls this once per text. Browser-safe, so no setImmediate.
 */
export const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Runs a calculation that is cut into steps, letting timers and requests in between them. Each pause
 * costs about a millisecond: one with thousands of short steps gives `everyMs`, and pauses only
 * when that long has passed since the last pause.
 */
export async function inSteps<T>(steps: Generator<void, T>, everyMs = 0): Promise<T> {
  let since = performance.now();
  let step = steps.next();
  while (!step.done) {
    if (performance.now() - since >= everyMs) {
      await yieldToEventLoop();
      since = performance.now();
    }
    step = steps.next();
  }
  return step.value;
}

/** Runs the same calculation from start to end, for a browser, a script or a test. */
export function atOnce<T>(steps: Generator<void, T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * Lets timers and requests that wait run before the caller goes on. `await` alone does not: it only
 * queues a microtask, so a loop of awaited calls that never touch the network or a timer holds the
 * process from start to end. On the server that is worse than slow: /health gets no answer, and
 * after three misses scripts/healthcheck.mjs kills the process with every job in it. A loop that
 * reads many texts calls this once per text. Browser-safe, so no setImmediate.
 */
export const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

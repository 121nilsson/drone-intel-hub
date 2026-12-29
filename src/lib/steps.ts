/**
 * Work that can be left for a while: a generator that stops wherever it may. A page runs it a slice
 * at a time so that it still answers a click; everything else runs it to its end with this.
 */
export function finish<T>(steps: Generator<void, T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

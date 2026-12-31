/** How long to wait before the second and the third try. */
const WAITS_MS: readonly number[] = [1_000, 5_000];

/**
 * Asks once more, and once again, when a read fails. A night is counted once a day, and one dropped
 * connection must not cost it. For reads, and for a write that may be done twice. The last failure is
 * thrown.
 */
export async function again<T>(ask: () => Promise<T>, waits = WAITS_MS): Promise<T> {
  for (const wait of waits)
    try {
      return await ask();
    } catch (e) {
      console.error(`[radar:scan] a read failed; tried again in ${wait} ms`, e);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  return ask();
}

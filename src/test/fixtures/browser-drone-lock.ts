/** Serialize callers like the browser's exclusive drone-collection lock. */
export function browserDroneLock() {
  let tail = Promise.resolve();
  return <T>(run: () => T): Promise<T> => {
    const result = tail.then(run);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}

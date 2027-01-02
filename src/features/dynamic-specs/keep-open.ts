/** Runs `work` while the browser asks before the page is left: what is not saved by then is lost. */
export async function whileOpen<T>(work: () => Promise<T>): Promise<T> {
  const ask = (e: BeforeUnloadEvent) => e.preventDefault();
  window.addEventListener("beforeunload", ask);
  try {
    return await work();
  } finally {
    window.removeEventListener("beforeunload", ask);
  }
}

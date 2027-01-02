/**
 * The answer of a server job, or an error saying why it did nothing. The jobs do not throw: one that
 * was refused or broke answers `ran: false` with empty counts, which read as a finished run.
 */
export function ranOrThrow<T extends { ran: boolean; reason: string }>(answer: T): T {
  if (answer.ran) return answer;
  throw new Error(
    answer.reason === "lock held"
      ? "another evaluation is running. Try again when it is done"
      : answer.reason,
  );
}

/** A message of the user by the time it entered the history, and the computer it was written on. */
export interface SentFrom {
  readonly createdAt: Date;
  /** An installation of the desktop app; `null` — the web or a task at its time. */
  readonly installationId: string | null;
}

/** The computer of the latest message; `null` — it came from none, or there is no message. */
export function latestComputer(messages: readonly SentFrom[]): string | null {
  const [latest] = messages.toSorted(
    (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
  );

  return latest?.installationId ?? null;
}

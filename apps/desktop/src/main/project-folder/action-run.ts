/** What every action of the folder works with. */
export type ActionRun = {
  folder: string;
  /** The time the action ends at, in milliseconds since 1970. */
  deadline: number;
  /** Nobody waits for the action any more: it stops and rejects. */
  signal: AbortSignal;
};

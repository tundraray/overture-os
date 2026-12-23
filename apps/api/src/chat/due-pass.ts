/**
 * The passes over rows with a term (due-row-pass.md): a schedule's term, a delayed message's (schedules KD-3,
 * composer-context KD-6) and the known end of an MCP connection. They live on the chat's side, which the schedules and
 * agents modules import.
 */

/** The delay between passes that left no work: under a minute, so a term comes in time (schedules NFR-03, DC-7). */
export const SCHEDULE_PASS_PERIOD_MS = 5_000;
/** Due rows one pass claims; a full batch means work remains and the next pass runs at once. */
export const SCHEDULE_PASS_BATCH = 20;

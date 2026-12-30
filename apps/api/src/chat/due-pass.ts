/**
 * The passes over rows with a term: a task's run, a delayed message's send and the known end of an MCP connection. They
 * live on the chat's side, which the tracker and agents modules import.
 */

/** The delay between passes that left no work: under a minute, so a term comes in time. */
export const DUE_PASS_PERIOD_MS = 5_000;
/** Due rows one pass claims; a full batch means work remains and the next pass runs at once. */
export const DUE_PASS_BATCH = 20;

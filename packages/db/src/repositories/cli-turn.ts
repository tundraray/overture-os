import { sql, type SQL } from 'drizzle-orm';

import { conversations, type ConversationCli } from '../schema';

/** Whether the CLI of a conversation works: a turn the server has stopped is over for everybody who asks. */
export const isCliTurnRunning = (
  cli: Pick<ConversationCli, 'turn'> | null,
): boolean => cli?.turn != null && cli.turn.stopped !== true;

/** {@link isCliTurnRunning} of a `conversations` row, `false` without one. */
export const cliTurnRuns: SQL<boolean> = sql<boolean>`coalesce(${conversations.cli} -> 'turn' <> 'null'::jsonb and ${conversations.cli} #> '{turn,stopped}' is null, false)`;

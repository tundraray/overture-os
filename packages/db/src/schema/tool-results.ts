import { index, primaryKey, text, uuid } from 'drizzle-orm/pg-core';

import { app } from './app';
import { conversations } from './conversations';
import {
  createdAt,
  externalJsonb,
  externalText,
  searchVector,
} from './helpers';

/**
 * The one place of a call's full result, keyed by the call of its session's history, with the known secrets masked:
 * of every successful or empty direct MCP call, and of any other call whose result reached the model as the wrapper.
 */
export const toolResults = app.table(
  'tool_results',
  {
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    callId: text('call_id').notNull(),
    /** The value a script reads with `readResult`. */
    value: externalJsonb('value').notNull(),
    /** The full text the reading tools page through and search. */
    text: externalText('text').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.callId] }),
    /** The full results a search finds (conversation-search KD-3). */
    index('tool_results_text_search_idx').using('gin', searchVector(t.text)),
  ],
);

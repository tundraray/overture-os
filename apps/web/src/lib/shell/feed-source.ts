/** What the store shows: a conversation or a sub-agent's chat. */
export type FeedSource =
  { kind: 'thread'; threadId: string } | { kind: 'agent'; agentId: string };

/** A feed's source as one string, `thread:<id>` or `agent:<id>`: a key, and a selector's primitive `sourceOfKey` turns back. */
export const sourceKeyOf = (source: FeedSource): string =>
  source.kind === 'thread'
    ? `thread:${source.threadId}`
    : `agent:${source.agentId}`;

export const sourceOfKey = (key: string): FeedSource => {
  const [kind, id = ''] = key.split(/:(.*)/s);
  return kind === 'thread'
    ? { kind: 'thread', threadId: id }
    : { kind: 'agent', agentId: id };
};

import type pg from 'pg';

/** What a listener does with the notifications of its channel. */
export interface ChannelHandlers {
  /** The payload of each notification on the channel. */
  onPayload(payload: string): void;
  /** The connection was lost: no notification comes any more. */
  onLost(error: Error): void;
}

/**
 * Holds one pooled connection on `LISTEN channel` until the returned function releases it. The connection goes
 * back to the pool destroyed: a listening connection must not serve queries.
 */
export async function listenChannel(
  pool: pg.Pool,
  channel: string,
  handlers: ChannelHandlers,
): Promise<() => void> {
  const client = await pool.connect();
  let released = false;
  const release = (error?: Error) => {
    if (released) return;
    released = true;
    client.release(error ?? true);
  };
  client.on('notification', (notice) => {
    if (notice.channel === channel) handlers.onPayload(notice.payload ?? '');
  });
  client.on('error', (error) => {
    release(error);
    handlers.onLost(error);
  });
  try {
    await client.query(`LISTEN "${channel}"`);
  } catch (error) {
    release(error instanceof Error ? error : undefined);
    throw error;
  }
  return () => release();
}

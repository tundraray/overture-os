import type pg from 'pg';

/** What a listener does with the notifications of its channels. */
interface ChannelHandlers {
  /** The payload of each notification and the channel it came from. */
  onPayload(payload: string, channel: string): void;
  /** The connection was lost: no notification comes any more. */
  onLost(error: Error): void;
}

/**
 * Holds one pooled connection on `LISTEN` of every channel until the returned function releases it. The connection
 * goes back to the pool destroyed: a listening connection must not serve queries. A connection that breaks before
 * it listens fails the call; one that breaks later is reported once, through `onLost`.
 */
export async function listenChannel(
  pool: pg.Pool,
  channels: readonly string[],
  handlers: ChannelHandlers,
): Promise<() => void> {
  const client = await pool.connect();
  let listening = false;
  let released = false;

  const release = (error?: Error) => {
    if (released) return;

    released = true;
    client.release(error ?? true);
  };

  client.on('notification', (notice) =>
    handlers.onPayload(notice.payload ?? '', notice.channel),
  );

  client.on('error', (error) => {
    // One broken connection can emit several errors.
    if (released) return;

    release(error);
    if (listening) handlers.onLost(error);
  });

  try {
    await client.query(
      channels.map((channel) => `LISTEN "${channel}"`).join('; '),
    );

    listening = true;
  } catch (error) {
    release(error instanceof Error ? error : undefined);
    throw error;
  }

  return () => release();
}

import { createParser } from 'eventsource-parser';
import type { Logger } from '@overture-os/common';
import { LiveEventSchema, type LiveEvent } from '@overture-os/contracts';

/** A frame the app cannot read costs only itself: a lost change is replaced by a reread. */
function readFrame(
  type: string | undefined,
  data: string,
  logger: Logger,
): LiveEvent | null {
  try {
    return LiveEventSchema.parse({ type, data: JSON.parse(data) });
  } catch (error) {
    logger.warn('desktop live frame dropped', { eventType: type, error });
    return type === 'change' ? { type: 'ready', data: {} } : null;
  }
}

/** Resolve watch when the server is listening, before the first send. */
export function watchThread(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  deliver: (event: LiveEvent) => void,
  disconnected: (error: unknown) => void,
  logger: Logger,
): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  async function read(ready: () => void) {
    const parser = createParser({
      onEvent({ event, data }) {
        if (signal.aborted) return;
        const frame = readFrame(event, data, logger);
        if (frame === null) return;
        if (frame.type === 'ready') ready();
        deliver(frame);
      },
    });

    const decoder = new TextDecoder();
    for await (const chunk of body) {
      if (signal.aborted) return;
      parser.feed(decoder.decode(chunk, { stream: true }));
    }
    throw new Error('The live stream closed');
  }

  return new Promise<void>((resolve, reject) => {
    // Switching tabs can stop the reader while the server is still opening the stream.
    signal.addEventListener('abort', () => resolve(), { once: true });
    void read(resolve).catch((error: unknown) => {
      if (signal.aborted) return;
      reject(error);
      disconnected(error);
    });
  });
}

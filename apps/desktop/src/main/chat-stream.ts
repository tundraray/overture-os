import { createParser } from 'eventsource-parser';
import { LiveEventSchema, type LiveEvent } from '@overture-os/contracts';

/** Resolve watch when the server is listening, before the first send. */
export function watchThread(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  deliver: (event: LiveEvent) => void,
  disconnected: () => void,
): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  async function read(ready: () => void) {
    const parser = createParser({
      onEvent({ event, data }) {
        if (signal.aborted) return;
        const frame = LiveEventSchema.parse({
          type: event,
          data: JSON.parse(data),
        });
        if (frame.type === 'ready') ready();
        deliver(frame);
      },
    });

    const decoder = new TextDecoder();
    for await (const chunk of body) {
      if (signal.aborted) return;
      parser.feed(decoder.decode(chunk, { stream: true }));
    }
  }

  return new Promise<void>((resolve, reject) => {
    // Switching tabs can stop the reader while the server is still opening the stream.
    signal.addEventListener('abort', () => resolve(), { once: true });
    function ended() {
      if (signal.aborted) return;
      reject(new Error('Stream closed'));
      disconnected();
    }
    void read(resolve).then(ended, ended);
  });
}

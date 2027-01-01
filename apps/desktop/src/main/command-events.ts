import { DesktopEventSchema, type DesktopEvent } from '@overture-os/contracts';

/** The events of the server's command stream, in their order. */
export async function* commandEvents(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<DesktopEvent> {
  const decoder = new TextDecoder();
  let text = '';

  for await (const chunk of stream) {
    text += decoder.decode(chunk, { stream: true });
    const events = text.split('\n\n');
    text = events.pop() ?? '';

    for (const event of events) {
      const lines = event.split('\n');

      const field = (name: string) =>
        lines.find((line) => line.startsWith(name))?.slice(name.length);

      const data = field('data: ');
      if (data !== undefined) {
        yield DesktopEventSchema.parse({
          type: field('event: '),
          data: JSON.parse(data),
        });
      }
    }
  }
}

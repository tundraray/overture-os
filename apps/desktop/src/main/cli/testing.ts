import {
  cliEntries,
  CliEventsSchema,
  type CliEntry,
  type CliEvent,
  type OpenCliCalls,
} from '@overture-os/contracts';

/** An entry of the history: one the computer told of, or the server's own. */
type Written = CliEntry | 'of the server';

/** The server's side of a conversation that begins with its first message: takes events as the contract says. */
export function openReceiver(conversationId: string) {
  let run = { id: '', accepted: 0 };
  let openCalls: OpenCliCalls = new Map();
  const closed = new Set<string>();

  const receiver = {
    events: [] as CliEvent[],
    history: ['of the server'] as Written[],
    runs: new Set<string>(),
    /** The server has stopped the turn and waits to hear that the computer has too. */
    stopped: false,
    /** The server closes these words with an error before the computer takes them. */
    close: (messageId: string) => closed.add(messageId),
    /** A gap in the numbers and a text no database takes are refused whole, as the route does. */
    take(text: string): Response {
      const { runId, events, stopDone } = CliEventsSchema.parse(
        JSON.parse(text),
      );

      if (run.id !== runId) run = { id: runId, accepted: 0 };

      receiver.runs.add(runId);
      const fresh = events.filter(({ number }) => number > run.accepted);
      const hasGap = fresh.length > 0 && fresh[0].number !== run.accepted + 1;
      if (hasGap || text.includes(String.raw`\u0000`)) {
        return new Response(null, { status: 400 });
      }

      const at = fresh.findIndex(
        (event) => 'messageId' in event && closed.has(event.messageId),
      );

      const taken = at === -1 ? fresh : fresh.slice(0, at);
      const refused = at === -1 ? undefined : fresh[at];
      const written = cliEntries(taken, openCalls, conversationId);
      ({ openCalls } = written);
      receiver.events.push(...taken);
      receiver.history.push(...written.entries);
      run.accepted += taken.length;
      if (stopDone && !refused) receiver.stopped = false;

      return Response.json({
        accepted: run.accepted,
        lastSeq: receiver.history.length,
        ...(refused &&
          'messageId' in refused && { refused: refused.messageId }),
        ...(receiver.stopped && { stop: true }),
      });
    },
  };

  return receiver;
}

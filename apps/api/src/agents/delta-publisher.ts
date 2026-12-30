import type { OnModuleDestroy } from '@nestjs/common';

import type { TextDelta } from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import type { CancelTimer, Clock } from '@overture-os/runtime';

/** The NOTIFY channel of text parts (design-chat.md, KD-3); `LiveHub` listens on it. */
export const AGENT_TEXT_DELTA_CHANNEL = 'agent_text_delta';

/** How long the parts after the first one are coalesced before they go out together. */
const COALESCE_MS = 100;

/** The largest JSON payload sent: below the 8000-byte NOTIFY payload limit. */
const MAX_PAYLOAD_BYTES = 7900;

export interface DeltaPublisherDeps {
  /** Sends one part as JSON to `AGENT_TEXT_DELTA_CHANNEL`. */
  readonly notify: (part: TextDelta) => Promise<void>;
  readonly clock: Pick<Clock, 'setTimer'>;
  readonly logger: Logger;
}

/** The parts of one agent and kind (of one tool call for `tool_args`) waiting for the window's timer. */
interface AgentWindow {
  pending: TextDelta | null;
  cancel: CancelTimer;
}

/**
 * The receiver of the agents' parts, `ON_TEXT_DELTA`: publishes an agent's text,
 * reasoning and tool-arguments parts to NOTIFY, each kind in its own window and the arguments
 * of each tool call in a window of their own. A part opening its text (`offset` 0) or arriving after a pause goes at
 * once and opens a 100 ms window; the parts of the same window arriving within it go out as one coalesced part with
 * the offset of its first part, and that opens the next window. A part with `offset` 0 (a new call) drops the unsent
 * parts of its window from the earlier call. Parts live only in this buffer (ADR-0001): a lost one
 * is healed by the reader rereading the history, so a failed send is a `warn` and nothing more.
 */
export class DeltaPublisher implements OnModuleDestroy {
  private readonly windows = new Map<string, AgentWindow>();
  /** Keeps the payloads in the order they were published: pool connections would race otherwise. */
  private sending: Promise<void> = Promise.resolve();

  constructor(private readonly deps: DeltaPublisherDeps) {}

  publish(delta: TextDelta): void {
    const key =
      delta.kind === 'tool_args'
        ? `${delta.agentId}:${delta.kind}:${delta.callId}`
        : `${delta.agentId}:${delta.kind}`;
    const window = this.windows.get(key);
    if (window === undefined || delta.offset === 0) {
      window?.cancel();
      this.send(delta);
      this.openWindow(key);
      return;
    }
    window.pending =
      window.pending === null
        ? delta
        : { ...window.pending, text: window.pending.text + delta.text };
  }

  onModuleDestroy(): void {
    for (const window of this.windows.values()) window.cancel();
    this.windows.clear();
  }

  private openWindow(key: string): void {
    const window: AgentWindow = { pending: null, cancel: () => {} };
    window.cancel = this.deps.clock.setTimer(COALESCE_MS, () =>
      this.closeWindow(key, window),
    );
    this.windows.set(key, window);
  }

  private closeWindow(key: string, window: AgentWindow): void {
    if (this.windows.get(key) !== window) return;
    if (window.pending === null) {
      this.windows.delete(key);
      return;
    }
    this.send(window.pending);
    this.openWindow(key);
  }

  private send(delta: TextDelta): void {
    const parts = notifyParts(delta);
    if (parts.length === 0) return;
    this.sending = this.sending
      .then(async () => {
        for (const part of parts) await this.deps.notify(part);
      })
      .catch((error: unknown) => {
        this.deps.logger.warn('text delta notify failed', {
          agentId: delta.agentId,
          kind: delta.kind,
          error,
        });
      });
  }
}

/**
 * The pieces a part is sent in, each at most `MAX_PAYLOAD_BYTES` UTF-8 bytes as JSON. A longer part is split between
 * code points, so a surrogate pair is never cut; each piece carries its own offset. An empty part sends nothing.
 */
function notifyParts(delta: TextDelta): TextDelta[] {
  if (delta.text === '') return [];
  if (jsonBytes(delta) <= MAX_PAYLOAD_BYTES) return [delta];

  // The envelope with the largest offset any piece can carry: the offset's digits only grow.
  const envelopeBytes = jsonBytes({
    ...delta,
    offset: delta.offset + delta.text.length,
    text: '',
  });
  const budget = MAX_PAYLOAD_BYTES - envelopeBytes;
  const parts: TextDelta[] = [];
  let offset = delta.offset;
  let piece = '';
  let pieceBytes = 0;
  for (const char of delta.text) {
    // The bytes the character takes inside a JSON string, escapes included.
    const charBytes = jsonBytes(char) - 2;
    if (piece !== '' && pieceBytes + charBytes > budget) {
      parts.push({ ...delta, offset, text: piece });
      offset += piece.length;
      piece = '';
      pieceBytes = 0;
    }
    piece += char;
    pieceBytes += charBytes;
  }
  parts.push({ ...delta, offset, text: piece });
  return parts;
}

function jsonBytes(value: TextDelta | string): number {
  return Buffer.byteLength(JSON.stringify(value));
}

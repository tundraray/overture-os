import {
  Inject,
  Injectable,
  type BeforeApplicationShutdown,
  type MessageEvent,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Observable, type Subscriber } from 'rxjs';
import { z } from 'zod';

import { CONVERSATION_CHANGE_CHANNEL } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  ConversationChangeSignalSchema,
  LiveDeltaSchema,
  RuntimeTreeSignalSchema,
  type ConversationChangeSignal,
  type LiveEvent,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  DATABASE_CONNECTION,
  listenChannel,
  type DatabaseConnection,
} from '@overture-os/db';
import {
  CLOCK,
  RUNTIME_TREE_CHANNEL,
  type CancelTimer,
  type Clock,
} from '@overture-os/runtime';

import { AGENT_TEXT_DELTA_CHANNEL } from '../../agents/delta-publisher';
import { PushService } from '../../push/push.service';

import {
  deltaTargets,
  noteTargets,
  runtimeChanges,
  type LiveStream,
  type Watch,
} from './live-filter';

/** How long the hub waits before each attempt to open a lost `LISTEN` connection again. */
const RECONNECT_MS = 1000;

/** How often an idle stream gets a `ping`, so that a proxy does not close it. */
const PING_MS = 20_000;

/** The payload of an `agent_text_delta` NOTIFY (a part `DeltaPublisher` sends). */
const TextDeltaSchema = z
  .object({ ownerId: z.string().min(1), rootId: z.string().min(1) })
  .and(LiveDeltaSchema);

/** One open SSE stream: the filter's view of it plus where its events go. */
interface HubStream extends LiveStream {
  readonly subscriber: Subscriber<MessageEvent>;
}

/** A contract event as Nest's `MessageEvent`: `type` is the SSE event name, `data` its JSON body. */
function messageEvent(event: LiveEvent): MessageEvent {
  return { type: event.type, data: event.data };
}

/** What the record of a sent event names: ids, kinds and the page's address, never a name. */
function eventFields(event: ConversationChangeSignal['event']) {
  switch (event.type) {
    case 'change':
      return {
        kind: event.data.kind,
        threadId: event.data.threadId,
        agentId: event.data.agentId ?? null,
      };
    case 'attention':
      return { kind: event.data.event, threadId: event.data.threadId };
    case 'notice':
      return { kind: event.data.kind, path: event.data.path };
  }
}

const READY = messageEvent({ type: 'ready', data: {} });
const PING = messageEvent({ type: 'ping', data: {} });

/**
 * The live updates of the API (design-chat.md, KD-2, KD-3; live-feed design-server.md, KD-1, KD-2): one pooled
 * connection per process listens on `runtime_tree`, `conversation_change` and `agent_text_delta` and hands the
 * signals to the open SSE streams. A runtime signal becomes `change` events by the rule of `runtimeChanges`, sent to
 * every stream of the conversation's owner; a `conversation_change` signal carries a ready event and its owner and
 * goes to that owner's streams; a text part goes only to the owner's streams that watch its agent (live-filter.ts).
 * Every event and part of a conversation that has a receiver leaves only while the owner sees its root (`rootOwner`);
 * `deleted`, whose root is already marked, and a notice, which names no conversation, go without that read.
 *
 * Only the streams live in memory (ADR-0001): a conversation is its root session, so an event names it by the
 * tree's root id, and the owner of a runtime signal is read only when the rule gives an event — one row of
 * `conversations` by its primary key, never remembered. A deleted conversation's root is marked and so has no
 * owner (`rootOwner` answers `undefined`): the runtime signals of its tree go to nobody, on this or another API
 * instance, from the moment the deletion commits; its `deleted` event carries the owner. A root that is no
 * conversation (a tree of another task type) and one whose project is closed to its owner have none either, and a
 * signal nobody can receive is dropped. A lost connection is reopened every second, and then every stream gets
 * `ready`: the signals of the gap are lost and the web rereads its screen.
 */
@Injectable()
export class LiveHub
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger: Logger;
  private readonly streams = new Set<HubStream>();
  /** Signals are handled one after another, so the parts of one agent keep their order. */
  private signals: Promise<void> = Promise.resolve();
  private releaseListener: (() => void) | undefined;
  private cancelReconnect: CancelTimer | undefined;
  private stopped = false;

  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly database: DatabaseConnection,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly push: PushService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.live' });
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.open();
  }

  beforeApplicationShutdown(): void {
    this.stopped = true;
    this.cancelReconnect?.();
    for (const stream of Array.from(this.streams)) stream.subscriber.complete();
    this.releaseListener?.();
    this.releaseListener = undefined;
  }

  /**
   * A stream of the owner: `ready` first, then the notes and parts meant for it and a `ping` every
   * 20 s. Unsubscribing (the tab closed the connection) removes the stream.
   */
  register(ownerId: string, watch: Watch | null): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      if (this.stopped) {
        subscriber.complete();
        return undefined;
      }
      const stream: HubStream = { ownerId, watch, subscriber };
      this.streams.add(stream);
      subscriber.next(READY);
      const ping = setInterval(() => subscriber.next(PING), PING_MS);
      return () => {
        clearInterval(ping);
        this.streams.delete(stream);
      };
    });
  }

  /** Listens on the three channels over one pooled connection; throws when it cannot. */
  private async open(): Promise<void> {
    this.releaseListener = await listenChannel(
      this.database.pool,
      [
        RUNTIME_TREE_CHANNEL,
        CONVERSATION_CHANGE_CHANNEL,
        AGENT_TEXT_DELTA_CHANNEL,
      ],
      {
        onPayload: (payload, channel) => this.enqueue(channel, payload),
        onLost: (error) => this.lost(error),
      },
    );
  }

  /** The connection failed: try again every second. */
  private lost(error: Error): void {
    this.releaseListener = undefined;
    this.logger.warn('live hub connection lost, reconnecting', { error });
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    this.cancelReconnect = this.clock.setTimer(RECONNECT_MS, () => {
      this.cancelReconnect = undefined;
      this.reconnect().catch((error: unknown) => {
        this.logger.warn('live hub reconnect failed, retrying', { error });
        if (!this.stopped) this.scheduleReconnect();
      });
    });
  }

  private async reconnect(): Promise<void> {
    if (this.stopped) return;
    await this.open();
    if (this.stopped) {
      this.beforeApplicationShutdown();
      return;
    }
    this.logger.info('live hub LISTEN restored', {
      streams: this.streams.size,
    });
    for (const stream of this.streams) stream.subscriber.next(READY);
  }

  private enqueue(channel: string, payload: string): void {
    this.signals = this.signals
      .then(() => this.handle(channel, payload))
      .catch((error: unknown) => {
        this.logger.warn('live signal dropped', { channel, error });
      });
  }

  private async handle(channel: string, payload: string): Promise<void> {
    // An attention event or a notice of an owner without streams goes push, so this signal is parsed even when nobody
    // listens.
    if (channel === CONVERSATION_CHANGE_CHANNEL) {
      await this.conversationSignal(payload);
      return;
    }
    // Nobody to tell: drop before parsing or looking anything up.
    if (this.streams.size === 0) return;
    if (channel === RUNTIME_TREE_CHANNEL) await this.runtimeSignal(payload);
    else if (channel === AGENT_TEXT_DELTA_CHANNEL) await this.delta(payload);
  }

  /** A task's row was written: its change events, when the rule gives any, to the conversation's owner. */
  private async runtimeSignal(payload: string): Promise<void> {
    const signal = RuntimeTreeSignalSchema.parse(JSON.parse(payload));
    const events = runtimeChanges(signal);
    if (events.length === 0) return;
    const ownerId = await this.conversations.rootOwner(signal.rootId);
    if (ownerId === undefined) return;
    for (const event of events) this.send(RUNTIME_TREE_CHANNEL, ownerId, event);
  }

  /**
   * A ready event of its writer: to its owner's streams, unless the conversation is closed to him. An attention event or
   * a notice of an owner with no stream in this process goes to `PushService`, which reads the conversation itself, not
   * awaited: a slow push service must not hold the signals behind it.
   */
  private async conversationSignal(payload: string): Promise<void> {
    const { ownerId, event } = ConversationChangeSignalSchema.parse(
      JSON.parse(payload),
    );
    if (noteTargets(ownerId, this.streams).length === 0) {
      if (event.type === 'attention')
        this.push.sendAttention(ownerId, event.data);
      if (event.type === 'notice') this.push.sendNotice(ownerId, event.data);
      return;
    }
    const checked =
      event.type === 'attention' ||
      (event.type === 'change' && event.data.kind !== 'deleted');
    if (checked && !(await this.seenByOwner(event.data.threadId))) return;
    this.send(CONVERSATION_CHANGE_CHANNEL, ownerId, event);
  }

  /** The conversation is live and its owner sees it now. */
  private async seenByOwner(rootId: string): Promise<boolean> {
    return (await this.conversations.rootOwner(rootId)) !== undefined;
  }

  /** One event of a conversation or a notice to every stream of the owner. */
  private send(
    channel: string,
    ownerId: string,
    event: ConversationChangeSignal['event'],
  ): void {
    const targets = noteTargets(ownerId, this.streams);
    this.logger.info('live event sent', {
      channel,
      type: event.type,
      ...eventFields(event),
      ownerId,
      streams: targets.length,
    });
    const message = messageEvent(event);
    for (const stream of targets) stream.subscriber.next(message);
  }

  /**
   * A model call's part: only to the owner's streams that watch its agent or the root's conversation, while the owner
   * sees the root. The root is read only for a part some stream watches.
   */
  private async delta(payload: string): Promise<void> {
    const delta = TextDeltaSchema.parse(JSON.parse(payload));
    const targets = deltaTargets(delta, this.streams);
    if (targets.length === 0) return;
    const { ownerId: _ownerId, rootId, ...data } = delta;
    if (!(await this.seenByOwner(rootId))) return;
    const event = messageEvent({ type: 'delta', data });
    for (const stream of targets) stream.subscriber.next(event);
  }
}

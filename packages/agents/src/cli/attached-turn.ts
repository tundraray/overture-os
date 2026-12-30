import type {
  AttentionEvent,
  CliEvent,
  CliFailure,
  CliInterruption,
  CliTurnEvents,
} from '@overture-os/contracts';
import type { ConversationCli, SessionPatch } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import { failedEvent, interruptedEvent } from '../agent/step/step-common';
import { signalConversation } from '../session/conversation-signal';
import type { NewHistoryEntry } from '../session/history';
import type { CliAgent } from './cli-agent';
import { cliEntries, closedCliCalls, type OpenCliCalls } from './cli-entries';
import type { CliBatchEnd } from './cli-turns';
import type { RequestCards } from './request-cards';

/** The turn that runs, as the conversation's row holds it. */
export type RunningCli = ConversationCli & {
  readonly turn: NonNullable<ConversationCli['turn']>;
};

/** What a step does with the turn it is attached to. */
export interface TurnRole {
  /** The turn compacts the CLI's context: it carries no message, takes none and gives no answer. */
  readonly compacts: boolean;
  /** The step stops the turn: writes what else goes with its end, in the transaction that closes it. */
  readonly stops?: () => Promise<void>;
}

/** The attention a root's turn end calls for; none for one that was cut off. */
const ATTENTION: Readonly<
  Record<Extract<CliEvent, { kind: 'end' }>['outcome'], AttentionEvent | null>
> = { completed: 'answer', interrupted: null, failed: 'failure' };

/**
 * A running turn of a CLI while a step is attached to it: takes its events in order and writes them into the history
 * together with the number of the last one, so a repeated event writes nothing. The turn is closed by its `end` event
 * or by the step, and its cards go with it.
 */
export class AttachedTurn {
  /** Aborted when the step is to let the command go: the turn is closed without its `end`, or a message waits for it. */
  readonly released = new AbortController();
  private accepted: number;
  private isClosed = false;
  /** The end of the live text already sent to the readers. */
  private live = { generationId: '', end: 0 };
  /** The writes one after another: the computer may repeat a batch while the first one is being stored. */
  private writing: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly agent: CliAgent,
    private readonly ctx: StepContext,
    private readonly cli: RunningCli,
    private open: OpenCliCalls,
    private readonly cards: RequestCards,
    private readonly role: TurnRole,
  ) {
    this.accepted = cli.turn.accepted;
  }

  get lastAccepted(): number {
    return this.accepted;
  }

  get closed(): boolean {
    return this.isClosed;
  }

  accept(batch: CliTurnEvents): Promise<CliBatchEnd> {
    return this.exclusively(async () => {
      if (this.isClosed) return { accepted: this.accepted };
      const events = batch.events.filter(
        ({ number }) => number > this.accepted,
      );
      if (events.length > 0 && events[0].number !== this.accepted + 1) {
        await this.break();
        return 'invalid';
      }
      if (events.length > 0 && !(await this.write(events))) return 'detached';
      if (!(await this.followRequests(batch.requests))) return 'detached';
      if (batch.live !== undefined && !this.isClosed) this.show(batch.live);
      return { accepted: this.accepted };
    });
  }

  /** The computer sent what the contract does not allow. */
  reject(): Promise<void> {
    return this.exclusively(() => this.break());
  }

  /** The turn did not start, or the computer can no longer run it. */
  fail(failure: CliFailure): Promise<boolean> {
    return this.exclusively(() =>
      this.close([failedEvent(failure.reason, null, failure)], {
        attention: 'failure',
      }),
    );
  }

  /** Closes the turn whose `end` will not come: what its open calls did is unknown. */
  interrupt(reason: CliInterruption | null): Promise<boolean> {
    return this.exclusively(() =>
      this.close([interruptedEvent(reason)], { interrupted: true }),
    );
  }

  /**
   * Something changed in the conversation: a card may have been answered, a message may wait in the queue. The step
   * lets the turn go for the next one to bring the message, but not while a card waits.
   */
  async heard(): Promise<void> {
    try {
      await this.exclusively(async () => {
        if (this.isClosed || !(await this.cards.settle(this.open))) return;
        await this.releaseForMessage();
      });
    } catch (error) {
      this.ctx.logger.error('cli turn released: its queue was not read', {
        ...this.logFields(),
        error,
      });
      this.released.abort();
    }
  }

  /** Resolves when no batch is being stored. */
  async settled(): Promise<void> {
    await this.exclusively(async () => {});
  }

  private exclusively<T>(work: () => Promise<T>): Promise<T> {
    const result = this.writing.then(work);
    // The caller gets the error; the next write does not depend on it.
    this.writing = result.catch(() => {});
    return result;
  }

  /** Cards by the open requests; a turn that is over or stops has none. `false` — the step is no longer current. */
  private async followRequests(
    requests: CliTurnEvents['requests'],
  ): Promise<boolean> {
    if (this.isClosed || this.role.stops !== undefined) return true;
    if (!(await this.cards.follow(requests, this.open))) return false;
    await this.releaseForMessage();
    return true;
  }

  private async releaseForMessage(): Promise<void> {
    const { agent, ctx, cards, role } = this;
    if (cards.waiting || role.compacts) return;
    const queued = await agent.inbox.listPending(ctx.taskId, agentOwner(ctx));
    if (queued.length > 0) this.released.abort();
  }

  private async break(): Promise<void> {
    if (this.isClosed) return;
    await this.close([failedEvent('cli_failed', null)], {
      attention: 'failure',
    });
    this.released.abort();
  }

  /** The entries of the events and their last number in one transaction; `false` — the step is no longer current. */
  private async write(events: readonly CliEvent[]): Promise<boolean> {
    const startedAt = Date.now();
    const { cli, ctx } = this;
    const { entries, open } = cliEntries(events, this.open, {
      executor: this.agent.run.model,
      at: new Date(startedAt),
    });
    const accepted = events[events.length - 1].number;
    const end = events.find((event) => event.kind === 'end');
    const stored =
      end === undefined
        ? await this.store(entries, {
            cli: { turn: { ...cli.turn, accepted } },
          })
        : await this.end(
            entries,
            {
              cli: {
                turn: null,
                costUsd:
                  end.costUsd === undefined
                    ? cli.costUsd
                    : (cli.costUsd ?? 0) + end.costUsd,
              },
              ...(end.outcome === 'interrupted' ? { interrupted: true } : {}),
            },
            end.outcome === 'completed' && this.role.compacts
              ? null
              : ATTENTION[end.outcome],
          );
    ctx.logger.info('cli events taken', {
      ...this.logFields(),
      events: events.length,
      kinds: events.map(({ kind }) => kind),
      accepted,
      outcome: stored ? 'stored' : 'fenced',
      ...(end === undefined ? {} : { turnOutcome: end.outcome }),
      durationMs: Date.now() - startedAt,
    });
    if (!stored) return false;
    this.accepted = accepted;
    this.open = open;
    this.isClosed = end !== undefined;
    return true;
  }

  /** Closes the turn without its `end`; its open calls have an unknown outcome. */
  private async close(
    events: readonly NewHistoryEntry[],
    end: { readonly attention?: AttentionEvent; readonly interrupted?: true },
  ): Promise<boolean> {
    const { attention = null, ...patch } = end;
    this.isClosed = await this.end(
      [...closedCliCalls(this.open, 'unknown', new Date()), ...events],
      { ...patch, cli: { turn: null } },
      attention,
    );
    return this.isClosed;
  }

  private async store(
    entries: readonly NewHistoryEntry[],
    patch: SessionPatch,
  ): Promise<boolean> {
    const { outcome } = await this.ctx.guard(() => this.append(entries, patch));
    return outcome === 'committed';
  }

  /** The last write of the turn: its cards go, and the message that stopped it counts as delivered only now. */
  private async end(
    entries: readonly NewHistoryEntry[],
    patch: SessionPatch,
    attention: AttentionEvent | null,
  ): Promise<boolean> {
    const { agent, ctx, cards, role } = this;
    const { stops } = role;
    const close = async (): Promise<void> => {
      await cards.withdraw();
      await stops?.();
      await this.append(entries, patch);
      if (attention !== null && ctx.parentId === null)
        await agent.attention(ctx, attention);
    };
    const { outcome } = await (stops === undefined
      ? ctx.guard(close)
      : ctx.guardWithDelivery(close));
    return outcome === 'committed';
  }

  private async append(
    entries: readonly NewHistoryEntry[],
    patch: SessionPatch,
  ): Promise<void> {
    const { agent, ctx } = this;
    await agent.history.append(ctx.taskId, entries);
    await agent.conversationRows.update(ctx.taskId, patch);
    // The step goes on, so no change of its task tells the readers about the entries.
    await signalConversation(agent.signals, {
      ownerId: agentOwner(ctx),
      event: {
        type: 'change',
        data: {
          threadId: ctx.rootId,
          kind: 'entries',
          agentId: ctx.taskId,
        },
      },
    });
  }

  /** Sends on the part of the live text the readers have not got yet. */
  private show({
    generationId,
    offset,
    text,
  }: NonNullable<CliTurnEvents['live']>): void {
    const { ctx } = this;
    const seen =
      this.live.generationId === generationId
        ? Math.max(0, this.live.end - offset)
        : 0;
    if (seen >= text.length) return;
    this.live = { generationId, end: offset + text.length };
    this.agent.onTextDelta?.({
      ownerId: agentOwner(ctx),
      rootId: ctx.rootId,
      agentId: ctx.taskId,
      generationId,
      kind: 'text',
      offset: offset + seen,
      text: text.slice(seen),
    });
  }

  private logFields() {
    return {
      agentId: this.ctx.taskId,
      turnId: this.cli.turn.id,
      executor: this.agent.run.model,
    };
  }
}

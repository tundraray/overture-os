import type {
  AttentionEvent,
  CliEvent,
  CliFailure,
  CliInterruption,
  CliTurnEvents,
} from '@overture-os/contracts';
import type {
  CliTurnMark,
  ConversationCli,
  SessionPatch,
} from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import { isPress } from '../agent/step/deliver';
import { failedEvent, interruptedEvent } from '../agent/step/step-common';
import type { NewHistoryEntry } from '../session/history';
import type { ActionCalls } from './action-calls';
import type { CliAgent } from './cli-agent';
import { cliEntries, closedCliCalls, type OpenCliCalls } from './cli-entries';
import type { CliBatchEnd } from './cli-turns';
import type { RequestCards } from './request-cards';
import { tellEntries } from './tell-entries';
import { markTurn } from './turn-mark';

/** The turn that runs, as the conversation's row holds it. */
export type RunningCli = ConversationCli & {
  readonly turn: NonNullable<ConversationCli['turn']>;
};

/** What a step does with the turn it is attached to. */
export interface TurnRole {
  /** The messages of the turn, by id; none — it compacts the CLI's context, takes no message and gives no answer. */
  readonly messageIds: readonly string[];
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
 * or by the step, and its cards and the open calls of plugins' actions go with it.
 */
export class AttachedTurn {
  /**
   * Aborted when the step is to let the command go: the turn is closed without its `end`, or a message or an action
   * waits for the next step.
   */
  readonly released = new AbortController();
  private accepted: number;
  private isClosed = false;
  private following: CliTurnMark | null = null;
  /** The open requests as the last batch named them; `undefined` — the attachment has brought none yet. */
  private requests: CliTurnEvents['requests'] | undefined;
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
    private readonly actions: ActionCalls,
    private readonly role: TurnRole,
  ) {
    this.accepted = cli.turn.accepted;
  }

  get closed(): boolean {
    return this.isClosed;
  }

  /** The turn marked at the end of this one, for the messages that came too late for it. */
  get next(): CliTurnMark | null {
    return this.following;
  }

  private get compacts(): boolean {
    return this.role.messageIds.length === 0;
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
      this.requests = batch.requests;
      if (!(await this.followRequests())) return 'detached';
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
   * Something changed in the conversation: a card may have been answered, an action may have ended, a message may wait in
   * the queue. The step lets the turn go for the next one to bring the message, but not while a card waits or an action
   * runs.
   */
  async heard(): Promise<void> {
    try {
      await this.exclusively(() => this.followRequests());
    } catch (error) {
      this.ctx.logger.error('cli turn released: its queue was not read', {
        ...this.logFields(),
        error,
      });
      this.released.abort();
    }
  }

  /** The attachment ended: resolves when no batch is being stored. The next one brings the open requests again. */
  async settled(): Promise<void> {
    await this.exclusively(async () => {
      this.requests = undefined;
      this.actions.detached();
    });
  }

  private exclusively<T>(work: () => Promise<T>): Promise<T> {
    const result = this.writing.then(work);
    // The caller gets the error; the next write does not depend on it.
    this.writing = result.catch(() => {});
    return result;
  }

  /**
   * Cards and actions by the open requests, once they are known; a turn that is over or stops has none. `false` — the
   * step is no longer current.
   */
  private async followRequests(): Promise<boolean> {
    if (this.isClosed || this.role.stops !== undefined) return true;
    const { cards, actions, requests } = this;
    if (requests !== undefined) {
      if (!(await cards.settle(requests, this.open))) return false;
      actions.settle(requests, cards.open);
    }
    await this.releaseForNext();
    return true;
  }

  /** Lets the turn go when the next step is to bring a message or to run an action. A press waits for the turn's end. */
  private async releaseForNext(): Promise<void> {
    const { agent, ctx, cards, actions } = this;
    if (actions.busy) return;
    if (actions.leaving) return this.released.abort();
    if (cards.waiting || this.compacts) return;
    const queued = await agent.inbox.listPending(ctx.taskId, agentOwner(ctx));
    if (!queued.every(isPress)) this.released.abort();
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
            end.outcome === 'completed' && this.compacts
              ? null
              : ATTENTION[end.outcome],
            this.lateFrom(end.messageIds),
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

  /** The seq of the first message the CLI did not get; `null` — none, or it got no message at all and starts no turn. */
  private lateFrom(got: readonly string[]): number | null {
    const { messageIds, stops } = this.role;
    if (stops !== undefined || got.length === 0) return null;
    const late = messageIds.filter((id) => !got.includes(id));
    return late.length === 0 ? null : Math.min(...late.map(Number));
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

  /**
   * The last write of the turn: its cards go, and the message that stopped it counts as delivered only now. The messages
   * from `lateFrom` on begin the next turn.
   */
  private async end(
    entries: readonly NewHistoryEntry[],
    patch: SessionPatch,
    attention: AttentionEvent | null,
    lateFrom: number | null = null,
  ): Promise<boolean> {
    const { agent, ctx, cards, actions, role } = this;
    const { stops } = role;
    const close = async (): Promise<void> => {
      await cards.withdraw();
      await actions.end(stops !== undefined);
      await stops?.();
      await this.append(entries, patch);
      if (lateFrom !== null)
        this.following = await markTurn(agent, ctx.taskId, lateFrom);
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
    await tellEntries(agent, ctx);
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

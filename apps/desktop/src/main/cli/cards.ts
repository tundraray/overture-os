import { randomUUID } from 'node:crypto';

import type { Logger } from '@overture-os/common';
import type {
  CliCall,
  CliDecision,
  CliDecisionOutcome,
  CliLedState,
} from '@overture-os/contracts';

import type { CliTurnRun, FeedEvent } from './adapter';

/** A card with its answer for the program; without a decision it waits for the user. */
type Card = {
  shown: CliLedState['cards'][number];
  reply: PromiseWithResolvers<CliDecision>;
};

/** The requests of the program to the user, each asked and decided once. */
export function openCards({
  add,
  onChange,
  logger,
}: {
  add: (event: FeedEvent) => void;
  /** A card was opened, decided or withdrawn. */
  onChange: () => void;
  logger: Logger;
}) {
  const cards = new Map<string, Card>();
  /** The calls of the program by their ids: a card shows the call it is about. */
  const calls = new Map<string, CliCall>();

  function withdraw(requestId: string): void {
    const card = cards.get(requestId);
    if (!card || card.shown.decision) return;

    cards.delete(requestId);
    logger.info('cli request withdrawn', { requestId });
    add({ kind: 'decision', requestId, answer: { kind: 'withdrawn' } });
    card.reply.reject(new Error('The program no longer waits'));
    onChange();
  }

  const shown = () => [...cards.values()].map((card) => card.shown);

  return {
    shown,
    isWaiting: () => shown().some(({ decision }) => decision === null),
    noteCalls(made: readonly CliCall[]): void {
      for (const call of made) calls.set(call.callId, call);
    },
    ask: (async (asked, withdrawn) => {
      withdrawn.throwIfAborted();
      const call = calls.get(asked.callId);
      if (!call) throw new Error('A request came before its call');

      const requestId = randomUUID();
      const request = { ...asked, requestId };
      const reply = Promise.withResolvers<CliDecision>();
      const createdAt = new Date().toISOString();

      cards.set(requestId, {
        shown: { request, call, createdAt, decision: null },
        reply,
      });

      logger.info('cli request opened', { requestId, kind: asked.kind });
      add({ kind: 'request', request });
      onChange();
      const leave = () => withdraw(requestId);
      withdrawn.addEventListener('abort', leave);

      try {
        return await reply.promise;
      } finally {
        withdrawn.removeEventListener('abort', leave);
      }
    }) satisfies CliTurnRun['ask'],
    /** The program gets the first answer to a request alone. */
    decide(requestId: string, answer: CliDecision): CliDecisionOutcome {
      const card = cards.get(requestId);
      if (!card) return 'gone';
      if (card.shown.decision) return 'accepted';

      const decision = { answer, decidedAt: new Date().toISOString() };
      cards.set(requestId, { ...card, shown: { ...card.shown, decision } });
      logger.info('cli request decided', { requestId, answer: answer.kind });
      add({ kind: 'decision', requestId, answer });
      card.reply.resolve(answer);
      onChange();
      return 'accepted';
    },
    withdrawAll(): void {
      for (const requestId of cards.keys()) withdraw(requestId);
    },
    /** The cards and the calls of the turns before are in the history. */
    forget(): void {
      cards.clear();
      calls.clear();
    },
  };
}

import type { MessageKeys, NestedKeyOf, TranslationValues } from 'use-intl';
import type { uiMessages } from './translations';
import {
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_PLAN_CONFIRMATION,
  AGENTS_CLI_START_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  TRAINER_OFFER_CONFIRMATION,
  type Confirmation,
  type HistoryEntry,
} from '@overture-os/contracts';
import { cliExecutorOf, cliNameOf, type FeedView } from '@overture-os/client';

type WaitingKey = MessageKeys<
  typeof uiMessages.en,
  NestedKeyOf<typeof uiMessages.en>
>;

/** Who asks for a decision: the user himself by a plugin's button, the conversation's chat, or an agent of it. */
export type Asker = 'user' | 'chat' | 'agent';

type WaitingSource = { key: WaitingKey; values?: TranslationValues };

/**
 * A CLI asks by its own name; the task follows it when its sub-agent asks, or a CLI the conversation's agent gave the
 * work to.
 */
function cliSource(
  decision: Confirmation,
  view: FeedView | null,
  description: string,
): WaitingSource | null {
  const executor = cliExecutorOf(view, decision.agentId);
  if (executor === null) return null;
  const delegated =
    view?.kind === 'thread' && decision.agentId !== view.chat.rootAgentId;
  const task =
    (decision.kind === AGENTS_CLI_PERMISSION_CONFIRMATION
      ? decision.content.subagentTask
      : undefined) ?? (delegated ? description : undefined);
  const cli = cliNameOf(executor);
  const asks =
    decision.kind === AGENTS_QUESTION_CONFIRMATION ? 'question' : 'permission';
  return task === undefined
    ? { key: `agents.cli.${asks}`, values: { cli } }
    : { key: `agents.cli.${asks}Of`, values: { cli, task } };
}

/** Who asks, over the card's title; null — the title says it. `view` — the feed the decision waits in. */
export function waitingSource(
  decision: Confirmation,
  view: FeedView | null,
  description: string,
): WaitingSource | null {
  const asker = askerOf(decision, view);
  const who = asker === 'agent' ? 'agent' : 'chat';
  switch (decision.kind) {
    case AGENTS_CLI_PERMISSION_CONFIRMATION:
    case AGENTS_QUESTION_CONFIRMATION:
    case AGENTS_TOOL_CONFIRMATION: {
      const cli =
        asker === 'user' ? null : cliSource(decision, view, description);
      if (cli !== null) return cli;
    }
  }
  switch (decision.kind) {
    case AGENTS_TOOL_CONFIRMATION:
    case LIBRARY_RECORD_CONFIRMATION:
      switch (asker) {
        case 'user':
          return { key: 'agents.decision.byUser' };
        case 'chat':
          return { key: 'agents.decision.byChat' };
        case 'agent':
          return {
            key: 'agents.decision.byAgent',
            values: { description },
          };
      }
    // MC-5: "Chat proposes:", "Agent “{name}” proposes:".
    case AGENTS_ACTION_PLAN_CONFIRMATION:
      return {
        key: 'agents.actionPlan.source',
        values: {
          who,
          description,
        },
      };
    // MC-44: "The chat asks you to connect:", "Agent “{description}” asks you to connect:".
    case AGENTS_CONNECT_CONFIRMATION:
      return {
        key: 'agents.connect.source',
        values: {
          who,
          description,
        },
      };
    // The trainer asks as the chat's sub-agent does (create-and-test KD-3).
    case AGENTS_QUESTION_CONFIRMATION:
    case TRAINER_PLAN_CONFIRMATION:
    case TRAINER_OFFER_CONFIRMATION:
      return {
        key: 'agents.question.source',
        values: {
          who,
          description,
        },
      };
    // question-card.md, part 3: the server asks, not the agent — "Server {name} asks for data:".
    case AGENTS_ELICITATION_CONFIRMATION:
      return decision.server === null
        ? null
        : {
            key: 'agents.elicitation.source',
            values: { server: decision.server },
          };
    case AGENTS_CLI_PERMISSION_CONFIRMATION:
    case AGENTS_CLI_PLAN_CONFIRMATION:
    case AGENTS_CLI_START_CONFIRMATION:
    case AGENTS_BRIEF_CONFIRMATION:
    case IDENTITY_INSTRUCTIONS_CONFIRMATION:
      return null;
  }
}

/** Whether a button press made the call `callId`, by the loaded entries of the conversation. */
const isPressed = (entries: readonly HistoryEntry[], callId: string): boolean =>
  entries.some(
    (entry) =>
      entry.kind === 'action_call' &&
      entry.content.source === 'button' &&
      entry.content.call.callId === callId,
  );

/** `view` — the feed the decision waits in; a decision of a sub-agent's own feed is that agent's. */
export function askerOf(decision: Confirmation, view: FeedView | null): Asker {
  if (view?.kind !== 'thread' || decision.agentId !== view.chat.rootAgentId)
    return 'agent';
  return isPressed(view.entries, decision.callId) ? 'user' : 'chat';
}

import type { MessageKeys, NestedKeyOf, TranslationValues } from 'use-intl';

import { cliExecutorOf, cliNameOf, type FeedView } from '@overture-os/client';
import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_PLAN_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  TRAINER_OFFER_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  type Confirmation,
} from '@overture-os/contracts';

import type { uiMessages } from '../translations';

type WaitingKey = MessageKeys<
  typeof uiMessages.en,
  NestedKeyOf<typeof uiMessages.en>
>;

/** Who asks: the assistant under its name, an ordinary chat, or an agent under it by its description. */
export type WaitingAsker = {
  who: 'assistant' | 'chat' | 'agent';
  name: string;
  description: string;
};

type WaitingSource = { key: WaitingKey; values?: TranslationValues };

/**
 * A CLI asks by its own name; the task follows it when its sub-agent asks, or a CLI the conversation's agent gave the
 * work to.
 */
function cliSource(
  { description }: WaitingAsker,
  decision: Confirmation,
  view: FeedView | null,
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
  asker: WaitingAsker,
  decision: Confirmation,
  view: FeedView | null,
): WaitingSource | null {
  switch (decision.kind) {
    case AGENTS_CLI_PERMISSION_CONFIRMATION:
    case AGENTS_QUESTION_CONFIRMATION: {
      const cli = cliSource(asker, decision, view);
      if (cli !== null) return cli;
    }
  }

  switch (decision.kind) {
    case AGENTS_TOOL_CONFIRMATION:
    case LIBRARY_RECORD_CONFIRMATION:
      return {
        key:
          asker.who === 'agent'
            ? 'agents.decision.byAgent'
            : 'agents.decision.byChat',
        values: asker,
      };
    case AGENTS_ACTION_PLAN_CONFIRMATION:
      return { key: 'agents.actionPlan.source', values: asker };
    case AGENTS_CONNECT_CONFIRMATION:
      return { key: 'agents.connect.source', values: asker };
    // The trainer asks as the chat's sub-agent does.
    case AGENTS_QUESTION_CONFIRMATION:
    case TRAINER_PLAN_CONFIRMATION:
    case TRAINER_OFFER_CONFIRMATION:
      return { key: 'agents.question.source', values: asker };
    // The server asks, not the agent — "Server {name} asks for data:".
    case AGENTS_ELICITATION_CONFIRMATION:
      return decision.server === null
        ? null
        : {
            key: 'agents.elicitation.source',
            values: { server: decision.server },
          };
    case AGENTS_CLI_PERMISSION_CONFIRMATION:
    case AGENTS_CLI_PLAN_CONFIRMATION:
    case AGENTS_BRIEF_CONFIRMATION:
    case IDENTITY_INSTRUCTIONS_CONFIRMATION:
      return null;
  }
}

/** `view` — the feed the decision waits in; a decision of a sub-agent's own feed is that agent's. */
export const askedByChat = (
  decision: Confirmation,
  view: FeedView | null,
): boolean =>
  view?.kind === 'thread' && decision.agentId === view.chat.rootAgentId;

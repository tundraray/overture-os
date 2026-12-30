import type { MessageKeys, NestedKeyOf, TranslationValues } from 'use-intl';
import type { uiMessages } from './translations';
import {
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
} from '@overture-os/contracts';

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

export function waitingSource(
  asker: WaitingAsker,
  decision: Confirmation,
): { key: WaitingKey; values?: TranslationValues } | null {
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
    case AGENTS_BRIEF_CONFIRMATION:
    case IDENTITY_INSTRUCTIONS_CONFIRMATION:
      return null;
  }
}

export function askedByChat(
  decision: Confirmation,
  rootAgentId: string | null,
) {
  return decision.agentId === rootAgentId;
}

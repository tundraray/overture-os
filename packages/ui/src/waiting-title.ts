import { stringField } from '@overture-os/client';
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
  PROPOSE_STEPS_TOOL,
  LibraryRecordCardSchema,
  FormSchema,
  TrainerPlanCardSchema,
  type Confirmation,
  type LibraryRecordCard,
} from '@overture-os/contracts';

type WaitingKey = MessageKeys<
  typeof uiMessages.en,
  NestedKeyOf<typeof uiMessages.en>
>;
export type WaitingTitle =
  | string
  | { builtinTool: string }
  | { message: WaitingKey; values?: TranslationValues };

export function recordCardOf(
  confirmation: Confirmation,
): LibraryRecordCard | null {
  if (confirmation.kind !== LIBRARY_RECORD_CONFIRMATION) return null;
  const card = LibraryRecordCardSchema.safeParse(confirmation.content);
  return card.success ? card.data : null;
}

const RECORD_HEADING = {
  create: 'agents.recordCard.create',
  edit: 'agents.recordCard.edit',
  delete: 'agents.recordCard.delete',
} as const;

/**
 * The title of a waiting card (message-queue.md, part 4): an action's tool, a brief's "Brief · {name}", a record
 * card's action, the first question asked, the personal instruction card's title. The stack's head and MC-7 read it.
 */
export function waitingTitleOf(decision: Confirmation): WaitingTitle {
  const tool =
    decision.server === null
      ? { builtinTool: decision.tool }
      : (decision.toolTitle ?? decision.tool);
  switch (decision.kind) {
    case AGENTS_TOOL_CONFIRMATION:
      return tool;
    // KD-3: the head, the call row and the group name read the one label of `propose_steps` in `tools.json`.
    case AGENTS_ACTION_PLAN_CONFIRMATION:
      return { builtinTool: PROPOSE_STEPS_TOOL };
    case AGENTS_BRIEF_CONFIRMATION: {
      const name = stringField(decision.args, 'deepAgent');
      return name === undefined
        ? { message: 'agents.brief.title' }
        : { message: 'agents.brief.titleNamed', values: { name } };
    }
    case LIBRARY_RECORD_CONFIRMATION: {
      const card = recordCardOf(decision);
      if (card === null) return tool;
      if (card.action === 'create')
        return { message: RECORD_HEADING.create, values: { kind: card.kind } };
      const name = card.previous?.name;
      return name === undefined
        ? tool
        : { message: RECORD_HEADING[card.action], values: { name } };
    }
    case AGENTS_QUESTION_CONFIRMATION: {
      // question-card.md, part 3: the form's title, else the question or the title of its first step.
      const asked = FormSchema.safeParse(decision.content);
      if (!asked.success) return tool;
      const [first] = asked.data.steps;
      return (
        asked.data.title ??
        (first.kind === 'choice' ? first.question : first.title)
      );
    }
    // question-card.md, part 3: a server's request is titled by the called tool.
    case AGENTS_ELICITATION_CONFIRMATION:
      return tool;
    case IDENTITY_INSTRUCTIONS_CONFIRMATION:
      return { message: 'agents.instructions.title' };
    // MC-44: "Connect {server}"; the card's `server` is the server it asks for.
    case AGENTS_CONNECT_CONFIRMATION:
      return decision.server === null
        ? tool
        : {
            message: 'agents.connect.title',
            values: { server: decision.server },
          };
    // create-and-test CT-08: "Plan · {name}" of the trainer's plan.
    case TRAINER_PLAN_CONFIRMATION: {
      const plan = TrainerPlanCardSchema.safeParse(decision.content);
      return plan.success
        ? {
            message: 'chat.testRun.plan.title',
            values: { name: plan.data.name },
          }
        : tool;
    }
    case TRAINER_OFFER_CONFIRMATION:
      return { message: 'chat.testRun.offer.title' };
  }
}

export function waitingSource(
  byChat: boolean,
  decision: Confirmation,
  description: string,
): { key: WaitingKey; values?: TranslationValues } | null {
  switch (decision.kind) {
    case AGENTS_TOOL_CONFIRMATION:
    case LIBRARY_RECORD_CONFIRMATION:
      return byChat
        ? { key: 'agents.decision.byChat' }
        : {
            key: 'agents.decision.byAgent',
            values: { description },
          };
    // MC-5: "Chat proposes:", "Agent “{name}” proposes:".
    case AGENTS_ACTION_PLAN_CONFIRMATION:
      return {
        key: 'agents.actionPlan.source',
        values: {
          who: byChat ? 'chat' : 'agent',
          description,
        },
      };
    // MC-44: "The chat asks you to connect:", "Agent “{description}” asks you to connect:".
    case AGENTS_CONNECT_CONFIRMATION:
      return {
        key: 'agents.connect.source',
        values: {
          who: byChat ? 'chat' : 'agent',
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
          who: byChat ? 'chat' : 'agent',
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
    case AGENTS_BRIEF_CONFIRMATION:
    case IDENTITY_INSTRUCTIONS_CONFIRMATION:
      return null;
  }
}

export function openDecisions(
  decisions: readonly Confirmation[],
): Confirmation[] {
  return decisions
    .filter((decision) => decision.status === 'open')
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function askedByChat(
  decision: Confirmation,
  rootAgentId: string | null,
) {
  return decision.agentId === rootAgentId;
}

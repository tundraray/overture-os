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
  PROPOSE_STEPS_TOOL,
  LibraryRecordCardSchema,
  FormSchema,
  TrainerPlanCardSchema,
  type Confirmation,
  type LibraryRecordCard,
} from '@overture-os/contracts';
import { cliExecutorOf, cliNameOf } from './cli-view';
import type { FeedView } from './to-feed';
import { stringField } from './tool-progress';

/**
 * A title as it is stored, a built-in tool's name — for a plugin's action with the title its call carries — or a phrase
 * of the interface catalogue.
 */
export type WaitingTitle =
  | string
  | { builtinTool: string; title?: string | undefined }
  | {
      message:
        | 'agents.brief.title'
        | 'agents.brief.titleNamed'
        | (typeof RECORD_HEADING)[keyof typeof RECORD_HEADING]
        | 'agents.instructions.title'
        | 'agents.connect.title'
        | 'chat.testRun.plan.title'
        | 'chat.testRun.offer.title'
        | 'agents.cli.planTitle'
        | 'agents.cli.startTitle'
        | (typeof PERMISSION_TITLE)[keyof typeof PERMISSION_TITLE];
      values?: Record<string, string>;
    };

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

/** What a CLI asks to be allowed. */
const PERMISSION_TITLE = {
  edit: 'agents.cli.subject.edit',
  command: 'agents.cli.subject.command',
  outside: 'agents.cli.subject.outside',
  network: 'agents.cli.subject.network',
} as const;

/**
 * The title of a waiting card (message-queue.md, part 4): an action's tool, a brief's "Brief · {name}", a record
 * card's action, the first question asked, the personal instruction card's title. The stack's head and MC-7 read it.
 * `view` — the feed the decision waits in: a CLI's plan is titled by the CLI.
 */
export function waitingTitleOf(
  decision: Confirmation,
  view: FeedView | null,
): WaitingTitle {
  const tool =
    decision.server === null
      ? { builtinTool: decision.tool, title: decision.action?.title }
      : (decision.toolTitle ?? decision.tool);
  switch (decision.kind) {
    case AGENTS_CLI_PERMISSION_CONFIRMATION:
      return { message: PERMISSION_TITLE[decision.content.subject] };
    case AGENTS_TOOL_CONFIRMATION:
      return tool;
    case AGENTS_CLI_START_CONFIRMATION:
      return {
        message: 'agents.cli.startTitle',
        values: { cli: cliNameOf(decision.content.executor) },
      };
    case AGENTS_CLI_PLAN_CONFIRMATION:
      return {
        message: 'agents.cli.planTitle',
        values: { cli: cliNameOf(cliExecutorOf(view, decision.agentId)) },
      };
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

export function openDecisions(
  decisions: readonly Confirmation[],
): Confirmation[] {
  return decisions
    .filter((decision) => decision.status === 'open')
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

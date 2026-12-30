import { z } from 'zod';

import {
  AGENTS_ELICITATION_CONFIRMATION,
  FormSchema,
} from '@overture-os/contracts';
import {
  RuntimeError,
  type Task,
  type TaskControl,
} from '@overture-os/runtime';

import { AgentsError } from '../errors';
import { isQuestion, isScript } from '../session/task-tree';

/** The part of a confirmation request (`ToolRunner.confirmationRequest`) the operations read. */
export const ConfirmationPayloadSchema = z.object({
  agentId: z.string(),
  description: z.string(),
  callId: z.string(),
  tool: z.string(),
  server: z.string().nullable(),
  /** The user's computer whose CLI asks; absent on every other card. Never shown to a client. */
  installationId: z.uuid().optional(),
  args: z.unknown(),
  content: z.unknown(),
});

/** The input of a confirmation question task (`effects.ask`, data-model/design-runtime.md KD-3): the request. */
export const QuestionInputSchema = z.object({
  kind: z.string(),
  payload: ConfirmationPayloadSchema,
});

/**
 * The input of an MCP server's request for data, a question asked in the middle of the call's step (chat-forms KD-4,
 * Data Model): the request with its server, the form in `content`, the server's requested schema the answers are
 * mapped back by, the server's message whole and its address from the registry.
 */
export const ElicitationQuestionSchema = z.object({
  kind: z.literal(AGENTS_ELICITATION_CONFIRMATION),
  payload: ConfirmationPayloadSchema.extend({
    server: z.string(),
    content: FormSchema,
    requestedSchema: z.record(z.string(), z.unknown()),
    serverMessage: z.string(),
    serverUrl: z.string(),
  }),
});

/** A CLI on another computer than the client's asks the card; `installationId` `null` — the web. */
export function answeredElsewhere(
  card: Pick<z.infer<typeof ConfirmationPayloadSchema>, 'installationId'>,
  installationId: string | null,
): boolean {
  return (
    card.installationId !== undefined && card.installationId !== installationId
  );
}

/** `TASK_NOT_FOUND` of the runtime is `AGENT_NOT_FOUND` here; other runtime codes pass unchanged (Notes 2). */
export async function asAgent<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof RuntimeError && error.code === 'TASK_NOT_FOUND') {
      throw new AgentsError('AGENT_NOT_FOUND', error.message, { cause: error });
    }
    throw error;
  }
}

export function agentNotFound(id: string): AgentsError {
  return new AgentsError('AGENT_NOT_FOUND', `Agent ${id} not found`);
}

/**
 * The owner's agent; `AGENT_NOT_FOUND` for a missing or another owner's one, for a question task (KD-3) and for a
 * background script.
 */
export async function agentTask(
  tasks: Pick<TaskControl, 'get'>,
  agentId: string,
  ownerId: string,
): Promise<Task> {
  const task = await asAgent(tasks.get(agentId, ownerId));
  if (isQuestion(task) || isScript(task)) throw agentNotFound(agentId);
  return task;
}

/** The parent of a task; `null` for a root. */
export async function parentOf(
  tasks: Pick<TaskControl, 'get'>,
  task: Task,
  ownerId: string,
): Promise<Task | null> {
  return task.parentId === null
    ? null
    : asAgent(tasks.get(task.parentId, ownerId));
}

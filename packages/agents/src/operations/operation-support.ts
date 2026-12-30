import type { Logger } from '@overture-os/common';
import {
  AGENTS_ELICITATION_CONFIRMATION,
  CalledActionSchema,
  FormSchema,
} from '@overture-os/contracts';
import type { Db } from '@overture-os/db';
import {
  RuntimeError,
  type Task,
  type TaskControl,
} from '@overture-os/runtime';
import { z } from 'zod';

import type { AccessAudit, AccessGate } from '../access-gate';
import { callAddress } from '../apps/call-address';
import { AgentsError } from '../errors';
import type { AgentsProviders } from '../model/providers/provider-registry';
import type {
  AgentTaskInput,
  Sessions,
  SessionStart,
} from '../session/sessions';
import { isQuestion, isScript } from '../session/task-tree';
import type { RecordLibrary } from '../start/record-library';
import {
  auditStartRefusal,
  resolveStart,
  type StartSource,
} from '../start/resolve-start';
import type { RunStart } from '../start/run-definition';
import { startLogFields } from '../tools/agents/start-child';

/** The part of a confirmation request (`ToolRunner.confirmationRequest`) the operations read. */
export const ConfirmationPayloadSchema = z.object({
  agentId: z.string(),
  description: z.string(),
  callId: z.string(),
  tool: z.string(),
  server: z.string().nullable(),
  /** The called action of a plugin; absent on every other card. */
  action: CalledActionSchema.optional(),
  /** The one value the conversation's permission of the call is for; absent when it is for any call of the tool. */
  command: z.string().optional(),
  /** The user's computer the call goes to; absent for a call that goes to none. Never shown to a client. */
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

/** The card asks about an action on another computer than the client's; `installationId` `null` — the web. */
export function answeredElsewhere(
  card: Pick<z.infer<typeof ConfirmationPayloadSchema>, 'installationId'>,
  installationId: string | null,
): boolean {
  return (
    card.installationId !== undefined &&
    callAddress({
      kind: 'card',
      installationId,
      callInstallationId: card.installationId,
    }).kind === 'none'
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

/** What `createAgent` works with. */
export interface AgentCreationDeps {
  readonly db: Db;
  readonly tasks: Pick<TaskControl, 'create'>;
  readonly sessions: Pick<Sessions, 'ensureSession'>;
}

/** An agent created outside a step: its task and its start. */
export interface AgentCreation {
  readonly task: Omit<
    Parameters<TaskControl['create']>[0],
    'input' | 'ownerId'
  > & {
    readonly ownerId: string;
  };
  readonly start: SessionStart;
  /** The task's input; empty when absent. */
  readonly input?: AgentTaskInput;
  /** What the creator writes in the same transaction, after the agent's session. */
  readonly after?: (agentId: string) => Promise<void>;
}

/**
 * Creates an agent outside a step (agent-launch.md): its task with its input (`TaskControl.create`), its session
 * written from the start (`Sessions.ensureSession`) and what `after` writes commit together — in the caller's
 * transaction, or in one of its own — so whoever sees the task sees the session (KD-8). No object is made here:
 * every step builds it anew (`AgentFactory`). With an `exclusiveKey` another unfinished task holds,
 * nothing is written and the answer is `null`.
 */
export function createAgent(
  deps: AgentCreationDeps,
  creation: AgentCreation & { readonly task: { exclusiveKey?: undefined } },
): Promise<{ agentId: string }>;
export function createAgent(
  deps: AgentCreationDeps,
  creation: AgentCreation,
): Promise<{ agentId: string } | null>;
export async function createAgent(
  deps: AgentCreationDeps,
  { task, start, after, input = {} }: AgentCreation,
): Promise<{ agentId: string } | null> {
  return deps.db.transaction(async () => {
    const taskId = await deps.tasks.create({ ...task, input });
    if (taskId === null) return null;
    await deps.sessions.ensureSession(
      { taskId, ownerId: task.ownerId, parentId: task.parentId ?? null },
      start,
    );
    await after?.(taskId);
    return { agentId: taskId };
  });
}

/** What `startRun` resolves and logs a start with. */
export interface StartRunDeps {
  readonly library: RecordLibrary;
  readonly access: AccessGate;
  /** `resolveStart` asks it whether the model of a start has a ready provider (model-providers KD-2). */
  readonly providers: Pick<AgentsProviders, 'readyConnection'>;
  readonly audit: AccessAudit;
  readonly logger: Logger;
}

/** What an agent starts on, and the log of the start once the agent exists. */
export interface StartedRun {
  readonly run: RunStart;
  done(agentId: string, rootId: string): void;
}

/**
 * The version, name and model of a start by `resolveStart` on behalf of the owner (KD-2), and the log of the
 * start once its agent exists; a refusal is logged and is `START_REFUSED` with its reason and model, and no
 * agent is made. Only a refusal of the access gate writes an `access_denied` record.
 */
export async function startRun(
  deps: StartRunDeps,
  ownerId: string,
  source: StartSource,
  place: {
    readonly parentId: string | null;
    readonly callerModel: string | null;
  },
): Promise<StartedRun> {
  const startedAt = Date.now();
  const { parentId, callerModel } = place;
  const resolution = await resolveStart(
    { ownerId, source, callerModel },
    { library: deps.library, access: deps.access, providers: deps.providers },
  );
  const entry = {
    ownerId,
    parentId,
    source: source.kind,
    resolution,
    startedAt,
  };
  if (resolution.kind === 'refused') {
    await auditStartRefusal(deps.audit, resolution);
    deps.logger.info(
      'agents start refused',
      startLogFields({
        ...entry,
        rootId: null,
        agentId: null,
        refusal: resolution.reason,
      }),
    );
    throw new AgentsError(
      'START_REFUSED',
      `A start from source ${source.kind} is refused: ${resolution.reason}`,
      {
        refusal: { reason: resolution.reason, model: resolution.model },
      },
    );
  }
  return {
    run: resolution.run,
    done: (agentId, rootId) =>
      deps.logger.info(
        'agents start done',
        startLogFields({ ...entry, rootId, agentId, refusal: null }),
      ),
  };
}

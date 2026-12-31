import type { Logger } from '@overture-os/common';
import {
  AGENT_TASK_TYPE,
  CLI_AGENT_TASK_TYPE,
  DEEP_AGENT_TASK_TYPE,
  TRAINER_TASK_TYPE,
  type FileSummary,
  type ToolRefusalReason,
} from '@overture-os/contracts';
import type { StepEffects } from '@overture-os/runtime';

import { FILE_NOT_FOUND } from '../../files';
import type { AgentTaskInput, RunStart, Sessions } from '../../session';
import { AgentsError } from '../../shared';
import {
  cliExecutorOf,
  descriptionLine,
  newCli,
  startLogFields,
  type CliPlace,
  type StartLogEntry,
} from '../../start';
import { inheritedWork, type ToolCaller, type ToolRunResult } from '../tool';

/**
 * The task type a run under a parent is created with: a deep agent's version runs as `DeepAgent`, the version of
 * a CLI's agent as `CliAgent`, any other run — a team member of a deep agent's version among them — as `Agent`.
 */
export function childTypeOf(run: RunStart): string {
  if (cliExecutorOf(run.version) !== null) return CLI_AGENT_TASK_TYPE;

  return run.version.kind === 'deep_agent' && run.subagent === null
    ? DEEP_AGENT_TASK_TYPE
    : AGENT_TASK_TYPE;
}

/** What a child's start writes with. */
export interface StartChildDeps {
  readonly sessions: Pick<Sessions, 'ensureSession'>;
  /** `AGENT_MAX_DEPTH`. */
  readonly maxDepth: number;
}

/** The step's commit and the parent a child is started in: the call's id becomes the child's `start_call_id`. */
export interface StartChildScope {
  readonly effects: StepEffects;
  readonly caller: ToolCaller;
  readonly callId: string;
}

type AnswerFields = NonNullable<AgentTaskInput['answerFields']>;

/** What a child is started on; owner and parent are the caller's. */
export interface StartChildRequest {
  /** The child's version, name and model, resolved by `resolveStart` before the commit. */
  readonly run: RunStart;
  readonly prompt: string;
  readonly description: string;
  /** The files the parent hands the child, checked against its own; none when absent. */
  readonly files?: readonly FileSummary[];
  /** Set only by `start_agent` with `fork`: the caller's history up to `throughSeq` precedes the child's. */
  readonly forkedFrom?: {
    readonly throughSeq: number;
  };
  /** Set only for a subagent of `task`: the runtime wakes the parent by the rule of awaited children. */
  readonly awaited?: boolean;
  /** Set by the procedure executor for a semantic operation only. */
  readonly procedureReadOnly?: true;
  /** Set only by `start_trainer`: the child runs as the trainer of a test run. */
  readonly testRun?: true;
  /** Set only for a child in a CLI: where it works. */
  readonly cli?: CliPlace;
  /** The fields the child answers with, named at the end of its task; none when absent or empty. */
  readonly answerFields?: Readonly<AnswerFields>;
}

/** The rule of an answer with fields. */
function answerRule(fields: Readonly<AnswerFields>): string {
  return [
    'Answer with one JSON object and nothing else. Its fields, each a non-empty string:',
    ...fields.map(
      (field) => `- ${field.name}: ${descriptionLine(field.description)}`,
    ),
  ].join('\n');
}

/** The one depth rule: a child of an agent at `depth` would be deeper than `AGENT_MAX_DEPTH`. */
export function childTooDeep(depth: number, maxDepth: number): boolean {
  return depth + 1 > maxDepth;
}

/**
 * The one start of a child agent inside its parent's step commit — by a start tool, by the
 * trainer, as the trainer of a test run and for each subagent of `task`: the child is not deeper than
 * `AGENT_MAX_DEPTH` (`DEPTH_LIMIT`), then
 * `effects.spawn` of a task of the child's type (`childTypeOf`) with its answer fields and the tracker tasks of the
 * caller's turn as input, then its session
 * and `task` entry by `Sessions.ensureSession` in the same transaction: the prompt, then the rule of the
 * answer when it has fields. After the commit the child exists whole; its object is built by `AgentFactory` for each
 * of its steps. Answers the child's id at once.
 */
export async function startChild(
  deps: StartChildDeps,
  { effects, caller, callId }: StartChildScope,
  request: StartChildRequest,
): Promise<string> {
  const { run, prompt, description, files, forkedFrom, awaited, testRun, cli } =
    request;

  if (childTooDeep(caller.depth, deps.maxDepth)) {
    throw new AgentsError(
      'DEPTH_LIMIT',
      `A child of an agent at depth ${caller.depth} is deeper than AGENT_MAX_DEPTH ${deps.maxDepth}`,
    );
  }

  const answerFields = request.answerFields ?? [];

  const input: AgentTaskInput = {
    ...inheritedWork(caller),
    ...(answerFields.length === 0 ? {} : { answerFields: [...answerFields] }),
    ...(testRun === undefined ? {} : { testRun }),
    ...(request.procedureReadOnly === true ? { procedureReadOnly: true } : {}),
  };

  const agentId = await effects.spawn({
    type: testRun === true ? TRAINER_TASK_TYPE : childTypeOf(run),
    input,
    ...(awaited === true ? { awaited } : {}),
  });

  await deps.sessions.ensureSession(
    { taskId: agentId, ownerId: caller.ownerId, parentId: caller.agentId },
    {
      run,
      prompt:
        answerFields.length === 0
          ? prompt
          : `${prompt}\n\n${answerRule(answerFields)}`,
      description,
      ...(files === undefined ? {} : { files }),
      ...(forkedFrom === undefined
        ? {}
        : { forkedThroughSeq: forkedFrom.throughSeq }),
      startCallId: callId,
      ...(cli === undefined ? {} : { cli: newCli(cli) }),
    },
  );

  return agentId;
}

/** A start that did not happen, as its log record describes it. */
type RefusedEntry = Omit<StartLogEntry, 'agentId' | 'refusal'>;

/** Logs a refused start and answers the call: `model` — the refused model, `text` — what the model reads. */
export function refuseStart(
  logger: Logger,
  entry: RefusedEntry,
  refusal: {
    readonly reason: ToolRefusalReason;
    readonly model?: string | null;
    readonly text?: string;
  },
): ToolRunResult {
  const { reason, model = null, text } = refusal;

  logger.info(
    'agents start refused',
    startLogFields({ ...entry, agentId: null, refusal: reason }),
  );

  return {
    kind: 'refused',
    reason,
    refusalDetail: model === null ? null : { model },
    ...(text === undefined ? {} : { text }),
  };
}

/** Logs a start whose call names a file the caller does not see and answers it as a tool error: nothing starts. */
export function refuseMissingFile(
  logger: Logger,
  entry: RefusedEntry,
): ToolRunResult {
  logger.info(
    'agents start refused',
    startLogFields({ ...entry, agentId: null, refusal: 'file_not_found' }),
  );

  return { kind: 'done', outcome: 'tool_error', text: FILE_NOT_FOUND };
}

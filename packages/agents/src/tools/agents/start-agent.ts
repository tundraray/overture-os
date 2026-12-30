import type { MessagesRepository } from '@overture-os/db';
import type { Logger } from '@overture-os/common';
import {
  type ChipRecord,
  type FileSummary,
  RecordNameSchema,
  START_AGENT_TOOL,
  ToolFileIdsSchema,
} from '@overture-os/contracts';
import { z } from 'zod';

import type { AccessAudit, AccessGate } from '../../access-gate';
import {
  type CliAccess,
  type CliStartRefusal,
  CLI_REFUSAL_TEXT,
} from '../../cli/cli-access';
import { FILE_NOT_FOUND } from '../../files/agent-files';
import type { ConversationFiles } from '../../files/conversation-files';
import type { RecordLibrary } from '../../start/record-library';
import type { History } from '../../session/history';
import type { Sessions } from '../../session/sessions';
import {
  auditStartRefusal,
  type NamedStartRequest,
  type NamedStartResolution,
  resolveNamedStart,
  resolveStart,
  type StartDeps,
  type StartRefusal,
} from '../../start/resolve-start';
import { FORK_AGENT, type InCommitAgentTool, type ToolCaller } from '../tool';
import { gateStart, type StartGate, type StartTarget } from './tool-gate';
import { startChild, startLogFields, type StartLogEntry } from './start-child';

/**
 * How an agent waits for what it started (KD-2): the model reads it in the description and in every
 * result of `start_agent` and `start_deep_agent`, so it ends its turn instead of polling `list_agents`.
 */
export const WAITING_RULE =
  'Do not wait for it with list_agents or any other call: when you have nothing else to do, end your turn with a short text and no tool calls. You are resumed automatically when its report arrives.';

/** The `files` of a start (conversation-files KD-6): the child gets them with its assignment. */
export const CHILD_FILES_ARG = ToolFileIdsSchema.optional().describe(
  'Ids of your files the started agent gets with its assignment, as the lines about the files name them; it sees no other file of yours',
);

/** Arguments of `start_agent`; there is no `model`. */
export const StartAgentArgsSchema = z.object({
  description: z
    .string()
    .min(1)
    .describe('A few words naming the assignment, shown in the list of agents'),
  agent: RecordNameSchema.describe(
    `The name of the agent to start, as the list of agents you may start gives it, or "${FORK_AGENT}" for a copy of yourself`,
  ),
  prompt: z
    .string()
    .min(1)
    .describe('The assignment: everything the agent needs to do the work'),
  files: CHILD_FILES_ARG,
});
export type StartAgentArgs = z.infer<typeof StartAgentArgsSchema>;

/**
 * What a name starts when records were chosen for the message, said in the descriptions of `start_agent` and
 * `start_deep_agent`: `resolveNamedStart` starts the chosen record, not the winner of the name.
 */
export const CHOSEN_RULE =
  'When the user chose records for the message you are answering, the name of each starts exactly that record, whoever else has the name.';

/**
 * What the model reads of `start_agent`: the fork, where the agents to start are listed, what any other name starts —
 * the agent of that name the owner sees, else a temporary agent — and what the name of a record chosen for the message
 * starts.
 */
const DESCRIPTION = [
  'Start an agent in the background on an assignment. It returns the agentId at once; the agent works on its own, and its report arrives as a message when it finishes.',
  WAITING_RULE,
  `Use agent "${FORK_AGENT}" to start a copy of yourself that sees your history so far.`,
  'The platform lists the agents you may start, by name, when there are any.',
  "A name not listed there still starts the agent of that name the user you work for can see — their own first, then a colleague's, then a system one; only a name none of these has starts a temporary general-purpose agent under that name, with your assignment.",
  CHOSEN_RULE,
  'An agent that works on the computer of the user, such as Codex or Claude Code, starts only when you answer his message sent from the desktop app, in a project with a folder on that computer; it gets nothing but the assignment and the files, and what it asks to be allowed is refused.',
].join('\n');

export interface StartAgentDeps {
  /** The start procedure asks it for the agent a name starts. */
  readonly library: RecordLibrary;
  /** The start procedure asks it about the child's model (design-access.md KD-4). */
  readonly access: AccessGate;
  /** The start procedure asks it whether the child's model has a ready provider (model-providers KD-2). */
  readonly providers: StartDeps['providers'];
  /** Gets the `access_denied` record of a start refused for its model, in `execute` (KD-6). */
  readonly audit: AccessAudit;
  /** `AGENT_MAX_DEPTH`. */
  readonly maxDepth: number;
  /** Writes the child's session in the commit that spawns its task. */
  readonly sessions: Pick<Sessions, 'ensureSession'>;
  /** The fork's link is read from the caller's history. */
  readonly messageRows: MessagesRepository;
  /** The records chosen for the message a call by name answers are read from the caller's history. */
  readonly history: Pick<History, 'answeredRecords'>;
  /** The files of the call are checked against the caller's (conversation-files DC-11). */
  readonly files: Pick<ConversationFiles, 'givenBy'>;
  /** Whether a CLI may start on the computer of the call. */
  readonly cliAccess: Pick<CliAccess, 'startRefusal'>;
  readonly logger: Logger;
}

/** What `prepare` hands `execute`: the call's target and the start procedure's answer. */
interface PreparedStart {
  readonly startedAt: number;
  readonly target: StartTarget;
  readonly resolution: NamedStartResolution;
  /** The records chosen for the message a call by name answers; none for a fork. */
  readonly chosen: readonly ChipRecord[];
  /** The summaries of the call's `files`; `undefined` when the caller does not see one of them. */
  readonly files: FileSummary[] | undefined;
  /** Why the CLI the name starts cannot work on the computer of the call; `null` — it can, or no CLI starts. */
  readonly cliRefusal: CliStartRefusal | null;
}

/**
 * `start_agent` (data-model design-agents.md, KD-5, Flow 1). Before the commit,
 * `prepare` asks the start procedure for the child's version and model on behalf of the caller's owner, the
 * caller's model the second link of the chain (KD-3): a fork repeats the caller's start; a name starts the
 * record the user chose for the message the call answers, when it is that record's name, else the winner of
 * the name among the agents the owner sees, else a temporary general-purpose agent under that name.
 * So neither the library nor the gate is asked while the commit transaction is open (ADR-0017). In the
 * commit the refusals go in order: `gateStart` (`not_allowed` for a deep agent's name), then
 * the model or its provider with the model's id (`model_not_configured` without one). A refusal is the call's
 * result and creates no task; otherwise the child is started on its version and its `agentId` is the result
 * of the same step. A fork gets the caller's version, name and model and a link to the caller's history
 * through the last entry before the answer that holds this call. A retried step repeats `prepare`; the start
 * of the committed attempt holds.
 */
export function createStartAgentTool(
  deps: StartAgentDeps,
): InCommitAgentTool<StartAgentArgs, PreparedStart> {
  const logger = deps.logger.child({ service: 'agents.start' });

  function refuse(
    caller: ToolCaller,
    args: StartAgentArgs,
    prepared: PreparedStart,
    reason:
      | Extract<StartGate, { kind: 'refused' }>['reason']
      | StartRefusal['reason']
      | CliStartRefusal
      | 'plugin_off',
    model: string | null,
    text?: string,
  ) {
    logger.info(
      'agents start refused',
      startLogFields({
        ownerId: caller.ownerId,
        rootId: caller.rootId,
        parentId: caller.agentId,
        agentId: null,
        ...loggedStart(args, prepared),
        refusal: reason,
        startedAt: prepared.startedAt,
      }),
    );
    return {
      kind: 'refused' as const,
      reason,
      refusalDetail: model === null ? null : { model },
      ...(text === undefined ? {} : { text }),
    };
  }

  /** The agent on the user's computer does not start; no other one takes its place. */
  function refuseCli(
    caller: ToolCaller,
    args: StartAgentArgs,
    prepared: PreparedStart,
    reason: CliStartRefusal | 'plugin_off',
  ) {
    const { why, tell } = CLI_REFUSAL_TEXT[reason];
    return refuse(
      caller,
      args,
      prepared,
      reason,
      null,
      `This agent did not start: ${why}. Do not start another agent in its place unless the user asks: tell him ${tell}.`,
    );
  }

  const namedRequest = (
    args: StartAgentArgs,
    caller: ToolCaller,
    chosen: readonly ChipRecord[],
  ): NamedStartRequest => ({
    ownerId: caller.ownerId,
    listed: caller.listed,
    name: args.agent,
    kind: 'agent',
    callerModel: caller.run.model,
    chosen,
  });

  return {
    name: START_AGENT_TOOL,
    description: DESCRIPTION,
    argsSchema: StartAgentArgsSchema,
    mode: 'in_commit',
    // The assignment prompt stays out of the log; the files by id only.
    loggedArgs: ({ agent, description, files }) => ({
      agent,
      description,
      files: files ?? [],
    }),
    async prepare({ callId, args, caller, installationId }) {
      const startedAt = Date.now();
      const { ownerId } = caller;
      const callerModel = caller.run.model;
      const files = await deps.files.givenBy(caller.agentId, args.files ?? []);
      if (args.agent === FORK_AGENT) {
        const resolution = await resolveStart(
          { ownerId, source: { kind: 'fork', run: caller.run }, callerModel },
          deps,
        );
        return {
          startedAt,
          target: { kind: 'fork' },
          resolution,
          chosen: [],
          files,
          cliRefusal: null,
        };
      }
      const chosen = await deps.history.answeredRecords(caller.agentId, callId);
      const resolution = await resolveNamedStart(
        namedRequest(args, caller, chosen),
        deps,
      );
      const recordKind =
        resolution.kind === 'other_kind' ? resolution.found : 'agent';
      return {
        startedAt,
        target: { kind: 'name', recordKind },
        resolution,
        chosen,
        files,
        cliRefusal:
          resolution.kind === 'cli'
            ? await deps.cliAccess.startRefusal(
                caller.rootId,
                // Only the user's own message sets a CLI to work: not a schedule and not a training.
                caller.attendance.kind === 'user' && caller.trainingId === null
                  ? (installationId ?? null)
                  : null,
              )
            : null,
      };
    },
    async execute({ callId, args, caller, effects, prepared, installationId }) {
      if (prepared === undefined) {
        throw new Error(
          `start_agent of agent ${caller.agentId} runs without its prepare`,
        );
      }
      const { target, resolution, files, cliRefusal } = prepared;
      // DC-11: one id the caller does not see, and no child starts.
      if (files === undefined) {
        logger.info(
          'agents start refused',
          startLogFields({
            ownerId: caller.ownerId,
            rootId: caller.rootId,
            parentId: caller.agentId,
            agentId: null,
            ...loggedStart(args, prepared),
            refusal: 'file_not_found',
            startedAt: prepared.startedAt,
          }),
        );
        return { kind: 'done', outcome: 'tool_error', text: FILE_NOT_FOUND };
      }
      const gate = gateStart(target);
      if (gate.kind === 'refused')
        return refuse(caller, args, prepared, gate.reason, null, gate.text);
      if (resolution.kind === 'other_kind') {
        throw new Error(
          `start_agent of agent ${caller.agentId} passed the gate with the name of a ${resolution.found}`,
        );
      }
      if (resolution.kind === 'plugin_off')
        return refuseCli(caller, args, prepared, 'plugin_off');
      if (cliRefusal !== null)
        return refuseCli(caller, args, prepared, cliRefusal);
      if (resolution.kind === 'refused') {
        await auditStartRefusal(deps.audit, resolution);
        return refuse(
          caller,
          args,
          prepared,
          resolution.reason,
          resolution.model,
        );
      }

      const agentId = await startChild(
        deps,
        { effects, caller, callId },
        {
          run: resolution.run,
          description: args.description,
          prompt: args.prompt,
          files,
          ...(resolution.kind === 'cli' && installationId !== undefined
            ? {
                cli: { installationId, placeId: `${caller.rootId}:${callId}` },
              }
            : {}),
          ...(target.kind === 'fork'
            ? {
                forkedFrom: {
                  throughSeq: await seqBeforeAnswer(
                    deps.messageRows,
                    caller,
                    callId,
                  ),
                },
              }
            : {}),
        },
      );
      logger.info(
        'agents start done',
        startLogFields({
          ownerId: caller.ownerId,
          rootId: caller.rootId,
          parentId: caller.agentId,
          agentId,
          ...loggedStart(args, prepared),
          refusal: null,
          startedAt: prepared.startedAt,
        }),
      );
      return {
        kind: 'done',
        outcome: 'success',
        text: `Agent started in the background, agentId ${agentId}. Its report will arrive as a message when it finishes. ${WAITING_RULE}`,
        childAgentId: agentId,
      };
    },
  };
}

/** The source, the name, the chosen records and the start procedure's answer of a call, as its start log names them. */
function loggedStart(
  args: StartAgentArgs,
  { target, resolution, chosen }: PreparedStart,
): Pick<StartLogEntry, 'source' | 'name' | 'chosenRecordIds' | 'resolution'> {
  return {
    source: target.kind,
    ...(target.kind === 'name' ? { name: args.agent } : {}),
    chosenRecordIds: chosen.map((record) => record.id),
    resolution,
  };
}

/** The fork's link (KD-7): the last entry of the caller before the `model_answer` that requested this call. */
async function seqBeforeAnswer(
  messageRows: MessagesRepository,
  caller: ToolCaller,
  callId: string,
): Promise<number> {
  const answerSeq = await messageRows.answerSeqOf(caller.agentId, callId);
  if (answerSeq === undefined) {
    throw new Error(
      `No answer of agent ${caller.agentId} requested call ${callId}`,
    );
  }
  return answerSeq - 1;
}

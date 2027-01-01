import { z } from 'zod';

import type {
  SettingsRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import type { TaskControl } from '@overture-os/runtime';

import { descendantOf, reportOf } from '../../session';
import {
  done,
  type OutsideAgentTool,
  type ToolCaller,
  type ToolRunResult,
} from '../tool';

import {
  pageAnswer,
  PageArgsShape,
  readPage,
  readToolResultSettings,
  RESULT_NOT_FOUND,
  searchOf,
} from './large-result';

/** What both tools read: a stored result of the caller or of its descendant, or the descendant's last message. */
const ResultArgsShape = {
  callId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'The callId the stored result names. Leave it out to read the last message of the agent in agentId.',
    ),
  agentId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Without callId: the id of the agent whose last message to read. With callId: the id of the agent whose history has the call. Leave it out for your own results.',
    ),
};

interface ResultArgs {
  readonly callId?: string | undefined;
  readonly agentId?: string | undefined;
}

const namesResult = ({ callId, agentId }: ResultArgs): boolean =>
  callId !== undefined || agentId !== undefined;

const NAMELESS_RESULT = 'give callId, agentId or both';

const ReadToolResultArgsSchema = z
  .object({ ...ResultArgsShape, ...PageArgsShape })
  .refine(namesResult, NAMELESS_RESULT);

type ReadToolResultArgs = z.infer<typeof ReadToolResultArgsSchema>;

/** The longest text `search_tool_result` looks for. */
const PATTERN_MAX_CHARS = 200;

const SearchToolResultArgsSchema = z
  .object({
    ...ResultArgsShape,
    pattern: z
      .string()
      .min(1)
      .max(PATTERN_MAX_CHARS)
      .describe(
        `The text to find: 1 to ${PATTERN_MAX_CHARS} characters, case-insensitive, not a regular expression.`,
      ),
  })
  .refine(namesResult, NAMELESS_RESULT);

type SearchToolResultArgs = z.infer<typeof SearchToolResultArgsSchema>;

/** How both tools are pointed at another agent. */
const AGENT_RESULTS =
  "For a result on a page of an agent's history pass that agent's agentId too. A report of an agent that ends with " +
  '«…» is cut: pass its agentId without callId to get its last message whole.';

const READ_DESCRIPTION =
  'Reads a part of a stored tool result by its callId: lines from offset (1 = first), at most limit lines and at most ' +
  'one page of a bounded size. The answer starts with a line that says which lines you got and where the next page ' +
  'starts. Use it when a tool result came to you as a stored result; for a summary or an analysis read every page, ' +
  `or say which lines you read. ${AGENT_RESULTS}`;

const SEARCH_DESCRIPTION =
  'Finds the lines of a stored tool result that contain a text (case-insensitive) and returns them with their line ' +
  `numbers; read around a line with read_tool_result. Use it when a tool result came to you as a stored result. ${AGENT_RESULTS}`;

function notFound(): ToolRunResult {
  return { kind: 'done', outcome: 'tool_error', text: RESULT_NOT_FOUND };
}

export interface ToolResultToolsDeps {
  /** The stored results, read on every call. */
  readonly toolResultRows: ToolResultsRepository;
  /** The key `tool_result_settings`, read on every call. */
  readonly settingsRows: Pick<SettingsRepository, 'read'>;
  /** The caller's task tree: an `agentId` is read only when it is the caller's descendant. */
  readonly tasks: Pick<TaskControl, 'listTree'>;
}

/**
 * `read_tool_result` and `search_tool_result` (tool-result-reading R-2): in every session, without a grant.
 * Both read only through `ToolResultsRepository.findForRun` with the caller's session and owner, so a result of another
 * session or owner answers exactly as a missing one. With `agentId` they read the session of that descendant of the
 * caller instead, or without `callId` the last message a completed one ended with; any other agent answers as a missing
 * result. Their own answers are never stored: only the direct MCP
 * path of the runner stores a result.
 */
export function createToolResultTools(
  deps: ToolResultToolsDeps,
): [
  OutsideAgentTool<ReadToolResultArgs>,
  OutsideAgentTool<SearchToolResultArgs>,
] {
  const { toolResultRows, settingsRows, tasks } = deps;

  /** The text the arguments name; `undefined` — there is none, or the agent is not a descendant of the caller. */
  async function textOf(
    { callId, agentId }: ResultArgs,
    caller: ToolCaller,
  ): Promise<string | undefined> {
    const agent =
      agentId === undefined
        ? undefined
        : descendantOf(
            await tasks.listTree(caller.rootId, caller.ownerId),
            caller.agentId,
            agentId,
          );

    if (agentId !== undefined && agent === undefined) return undefined;
    if (callId === undefined) {
      return agent?.status === 'completed' ? reportOf(agent.result) : undefined;
    }

    const found = await toolResultRows.findForRun({
      callId,
      taskId: agentId ?? caller.agentId,
      ownerId: caller.ownerId,
    });

    return found?.text;
  }

  const read: OutsideAgentTool<ReadToolResultArgs> = {
    name: 'read_tool_result',
    readOnly: true,
    description: READ_DESCRIPTION,
    argsSchema: ReadToolResultArgsSchema,
    mode: 'outside',
    async execute({ args, caller, callId, logger }) {
      const startedAt = Date.now();
      const stored = await textOf(args, caller);
      if (stored === undefined) {
        logger.info('stored result read', {
          callId: args.callId ?? null,
          agentId: args.agentId ?? null,
          readerCallId: callId,
          found: false,
          offset: args.offset,
          durationMs: Date.now() - startedAt,
        });

        return notFound();
      }

      const page = await readPage(settingsRows, stored, args);

      logger.info('stored result read', {
        callId: args.callId ?? null,
        agentId: args.agentId ?? null,
        readerCallId: callId,
        found: true,
        offset: args.offset,
        lastLine: page.kind === 'page' ? page.lastLine : null,
        totalLines: page.kind === 'page' ? page.totalLines : page.total,
        durationMs: Date.now() - startedAt,
      });

      return pageAnswer(page, args.offset);
    },
  };

  const search: OutsideAgentTool<SearchToolResultArgs> = {
    name: 'search_tool_result',
    readOnly: true,
    description: SEARCH_DESCRIPTION,
    argsSchema: SearchToolResultArgsSchema,
    mode: 'outside',
    // The pattern is a piece of the result's content: the log keeps only which result was searched.
    loggedArgs: (args) => ({ callId: args.callId, agentId: args.agentId }),
    async execute({ args, caller, callId, logger }) {
      const startedAt = Date.now();
      const stored = await textOf(args, caller);

      const found =
        stored === undefined
          ? undefined
          : searchOf(stored, args.pattern, {
              maxTokens: (await readToolResultSettings(settingsRows))
                .readMaxTokens,
            });

      logger.info('stored result searched', {
        callId: args.callId ?? null,
        agentId: args.agentId ?? null,
        readerCallId: callId,
        found: stored !== undefined,
        matches: found?.kind === 'found' ? found.total : 0,
        shown: found?.kind === 'found' ? found.shown : 0,
        durationMs: Date.now() - startedAt,
      });

      if (found === undefined) return notFound();

      return found.kind === 'found'
        ? done(found.text)
        : {
            kind: 'done',
            outcome: 'empty',
            text: `no line matches "${args.pattern}"`,
          };
    },
  };

  return [read, search];
}

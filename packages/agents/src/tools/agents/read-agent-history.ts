import type { SettingsRepository } from '@overture-os/db';
import type { TaskControl } from '@overture-os/runtime';
import { z } from 'zod';

import type { AnswerCall, HistoryEntry } from '../../session/history-entries';
import type { History } from '../../session/history';
import { descendantOf } from '../../session/task-tree';
import { PageArgsShape, pageAnswer, readPage } from '../results/large-result';
import type { OutsideAgentTool } from '../tool';

/** The tool a caller with `list_agents` reads its descendants' histories with (descendant-history KD-1). */
export const READ_AGENT_HISTORY_TOOL = 'read_agent_history';

/** The header line of an entry: its number, its kind and what the kind puts there. */
function header(entry: HistoryEntry, details: readonly string[] = []): string {
  return `[#${entry.seq} ${[entry.kind, ...details].join(' ')}]`;
}

function callLine(call: AnswerCall): string {
  return (
    `call ${call.callId}: ${call.tool}` +
    (call.server === null ? '' : ` (server ${call.server})`) +
    ` ${JSON.stringify(call.args ?? null)}`
  );
}

/**
 * The lines of one entry (descendant-history KD-4, the page table); `null` for a call record the feed does not show
 * either: a confirmation, a decision and a send mark — and for a platform message, which only its own agent reads.
 */
function entryLines(entry: HistoryEntry): string[] | null {
  switch (entry.kind) {
    case 'user_message':
    case 'notice':
      return [header(entry), entry.content.text];
    case 'task': {
      const files = entry.content.files.map((file) => file.name);
      return [
        header(entry),
        entry.content.text,
        ...(files.length === 0 ? [] : [`files: ${files.join(', ')}`]),
      ];
    }
    case 'model_answer':
      return [
        header(
          entry,
          entry.content.parentCallId === undefined
            ? []
            : [`parent=${entry.content.parentCallId}`],
        ),
        ...(entry.content.text === '' ? [] : [entry.content.text]),
        ...entry.content.toolCalls.map(callLine),
      ];
    case 'action_call':
      return [
        header(entry, [`source=${entry.content.source}`]),
        callLine(entry.content.call),
      ];
    case 'procedure_operation': {
      const { procedureCallId, operationId, call } = entry.content;
      return [
        header(entry, [
          `parent=${procedureCallId}`,
          `operation=${operationId}`,
          `callId=${call.callId}`,
          `tool=${call.tool}`,
        ]),
      ];
    }
    case 'tool_result': {
      const { content } = entry;
      return [
        header(entry, [
          `callId=${content.callId}`,
          `tool=${content.tool}`,
          ...(content.server === null ? [] : [`server=${content.server}`]),
          `outcome=${content.outcome}`,
          ...(content.outcome === 'rejected' ? ['by=user'] : []),
          ...(content.refusalReason === null
            ? []
            : [`reason=${content.refusalReason}`]),
        ]),
        ...(content.text === null ? [] : [content.text]),
        ...(content.procedureValue?.kind === 'invalid'
          ? [`procedure validation: ${content.procedureValue.reason}`]
          : []),
        ...(content.output == null ? [] : ['output:', content.output]),
      ];
    }
    case 'agent_message':
      return [
        header(entry, [`from=${entry.content.agentId}`]),
        entry.content.text,
      ];
    case 'child_report': {
      const { content } = entry;
      return [
        header(entry, [
          `agent=${content.agentId}`,
          `status=${content.status}`,
          ...(content.reason === null ? [] : [`reason=${content.reason}`]),
        ]),
        `description: ${content.description}`,
        ...(content.message === null ? [] : [`error: ${content.message}`]),
        ...(content.text === null ? [] : [content.text]),
        ...(content.document === null
          ? []
          : [`report document: ${content.document.id}`]),
      ];
    }
    case 'event':
      return [
        header(entry, [
          entry.content.event,
          ...(entry.content.reason === null
            ? []
            : [`reason=${entry.content.reason}`]),
          ...(entry.content.model === null
            ? []
            : [`model=${entry.content.model}`]),
        ]),
      ];
    case 'compaction':
      return [
        header(entry),
        'The history was compacted here for the model; the entries above are shown in full.',
      ];
    case 'tool_confirmation':
    case 'tool_decision':
    case 'tool_sent':
    case 'platform_message':
      return null;
  }
}

/**
 * The text of a history (descendant-history KD-3): its entries in order, each from its header line and ending with a
 * line break. An entry's text depends on that entry alone, so an appended entry moves no line already read.
 */
export function historyText(entries: readonly HistoryEntry[]): string {
  return entries
    .map((entry) => entryLines(entry))
    .filter((lines) => lines !== null)
    .map((lines) => `${lines.join('\n')}\n`)
    .join('');
}

const ReadAgentHistoryArgsSchema = z.object({
  agentId: z
    .string()
    .min(1)
    .describe(
      'Id of an agent you started, or of one it started, as list_agents names it',
    ),
  ...PageArgsShape,
});
type ReadAgentHistoryArgs = z.infer<typeof ReadAgentHistoryArgsSchema>;

export interface ReadAgentHistoryDeps {
  readonly tasks: Pick<TaskControl, 'listTree'>;
  readonly history: Pick<History, 'after'>;
  /** The key `tool_result_settings`, read on every call: its `readMaxTokens` bounds a page (NFR-01). */
  readonly settingsRows: Pick<SettingsRepository, 'read'>;
}

/**
 * `read_agent_history` (descendant-history KD-1…KD-5): a page of the history of a descendant of the caller, read now
 * and written nowhere. Any other agent is refused with `unknown_agent`, as by `message_agent`, before its history is
 * read. A fork's own entries are its history: the inherited part is its parent's.
 */
export function createReadAgentHistoryTool(
  deps: ReadAgentHistoryDeps,
): OutsideAgentTool<ReadAgentHistoryArgs> {
  return {
    name: READ_AGENT_HISTORY_TOOL,
    readOnly: true,
    description:
      'Reads the history of an agent you started (or one it started) in pages: its task, its answers and tool calls, ' +
      'the results it got and the messages and reports it received. Read it to answer what the agent did or found ' +
      'before you message it or start the work again; for a summary read every page. The answer starts with a line ' +
      'that says which lines you got and where the next page starts.',
    argsSchema: ReadAgentHistoryArgsSchema,
    mode: 'outside',
    async execute({ args, caller, logger }) {
      const startedAt = Date.now();
      const tree = await deps.tasks.listTree(caller.rootId, caller.ownerId);
      const found =
        descendantOf(tree, caller.agentId, args.agentId) !== undefined;
      const logFields = {
        agentId: caller.agentId,
        rootId: caller.rootId,
        targetAgentId: args.agentId,
        found,
        offset: args.offset,
      };
      if (!found) {
        logger.info('agent history read', {
          ...logFields,
          durationMs: Date.now() - startedAt,
        });
        return { kind: 'refused', reason: 'unknown_agent' };
      }
      const text = historyText(await deps.history.after(args.agentId, 0));
      const page = await readPage(deps.settingsRows, text, args);
      logger.info('agent history read', {
        ...logFields,
        lastLine: page.kind === 'page' ? page.lastLine : null,
        totalLines: page.kind === 'page' ? page.totalLines : page.total,
        durationMs: Date.now() - startedAt,
      });
      return pageAnswer(page, args.offset, [
        `[history of agent ${args.agentId}; read its stored results with read_tool_result and ` +
          `search_tool_result with agentId "${args.agentId}".]`,
      ]);
    },
  };
}

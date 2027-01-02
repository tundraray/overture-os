import { z } from 'zod';

import type { CliCallOutcome } from '@overture-os/contracts';

import type { CallBody, CallResult } from '../adapter';
import { shown, shownPath, TEXT_LIMIT_BYTES, textPart } from '../event-text';

import type { Item, ItemOf } from './protocol';

/** A shell with one script, quoted as Codex joins its arguments: '...' as it is, "..." with escapes, or both in turn. */
const SHELL_COMMAND =
  /^(?:"[^"]*[\\/]|[^\s"']*[\\/])?(?:pwsh|powershell|bash|zsh|sh)(?:\.exe)?"? (?:-\w+ )*((?:'[^']*'|"(?:[^"\\]|\\.)*")+)$/i;

/** The script a command gives to the shell; a command joined in another way stays whole. */
export const plainCommand = (command: string): string =>
  SHELL_COMMAND.exec(command)?.[1].replaceAll(
    /'([^']*)'|"((?:[^"\\]|\\.)*)"/g,
    (_part, plain?: string, escaped?: string) =>
      plain ?? escaped?.replaceAll(/\\(.)/gs, '$1') ?? '',
  ) ?? command;

/** A command that only reads one file, or only searches, is shown as that. */
function commandCall(
  { command, commandActions }: ItemOf<'commandExecution'>,
  folder: string,
): CallBody {
  const [action, ...others] = commandActions;
  if (action !== undefined && others.length === 0) {
    const path = action.path ? shownPath(folder, action.path) : undefined;
    if (action.type === 'read' && path !== undefined) {
      return { name: 'cli_read', args: { path } };
    }
    if (action.type === 'search' && action.query) {
      return {
        name: 'cli_search',
        args: { query: action.query, ...(path !== undefined && { path }) },
      };
    }
  }

  return {
    name: 'cli_command',
    args: { command: shown(plainCommand(command)) },
  };
}

/** The comparisons of all the files of an edit together stay within the limit of one text. */
function editCall({ changes }: ItemOf<'fileChange'>, folder: string): CallBody {
  let left = TEXT_LIMIT_BYTES;

  const files = changes.map(({ path, kind, diff }) => {
    const { text, cut } = textPart(diff, left);
    left -= Buffer.byteLength(text);
    return {
      path: shownPath(folder, path),
      change: kind.type,
      // Nothing of it fits: an empty comparison would read as an edit without changes.
      diff: cut && text === '' ? undefined : text,
      ...(cut && { cut }),
    };
  });

  return { name: 'cli_edit', args: { files } };
}

/** Items that open a row when they start and close it when they complete. */
export type RunningItem = ItemOf<
  'commandExecution' | 'fileChange' | 'mcpToolCall'
>;
export const isRunning = (item: Item): item is RunningItem =>
  ['commandExecution', 'fileChange', 'mcpToolCall'].includes(item.type);

export function runningCall(item: RunningItem, folder: string): CallBody {
  switch (item.type) {
    case 'commandExecution':
      return commandCall(item, folder);
    case 'fileChange':
      return editCall(item, folder);
    case 'mcpToolCall':
      return {
        name: 'cli_mcp',
        args: {
          server: item.server,
          tool: item.tool,
          args: shown(JSON.stringify(item.arguments ?? {})),
        },
      };
  }
}

const OUTCOMES: Record<RunningItem['status'], CliCallOutcome> = {
  inProgress: 'unknown',
  completed: 'success',
  failed: 'error',
  declined: 'refused',
};

const TextBlockSchema = z.object({ type: z.literal('text'), text: z.string() });

/** The texts of an MCP result; any other block is named by its data. */
const contentText = (content: readonly unknown[]): string =>
  content
    .map(
      (block) =>
        TextBlockSchema.safeParse(block).data?.text ?? JSON.stringify(block),
    )
    .join('\n');

/** `output` — what the program printed, when the item itself does not carry it. */
export function runningResult(item: RunningItem, output: string): CallResult {
  const outcome = OUTCOMES[item.status];

  switch (item.type) {
    case 'commandExecution':
      return {
        outcome,
        ...textPart(item.aggregatedOutput ?? output),
        ...(item.exitCode !== null && { exitCode: item.exitCode }),
      };
    case 'fileChange':
      return { outcome, text: '', cut: false };
    case 'mcpToolCall':
      return {
        outcome,
        ...textPart(
          item.error?.message ?? contentText(item.result?.content ?? []),
        ),
      };
  }
}

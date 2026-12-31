import {
  pluginActionToolName,
  PROJECT_FOLDER_ACTIONS,
  type ProjectFolderAction,
  type ProjectFolderArgs,
} from '@overture-os/contracts';

import { parsedResult } from './tool-reason';
import type { ValueRow } from './value-row-format';

const isCallOf = (action: ProjectFolderAction, tool: string): boolean =>
  tool === pluginActionToolName('project_folder', action);

/** A call after which the files of the project's folder may differ. */
export const mayChangeFiles = (tool: string): boolean =>
  isCallOf('write_file', tool) || isCallOf('run_program', tool);

/** The file change a plugin's call asks for; `null` for any other action. */
export const fileEditOf = (
  tool: string,
  args: unknown,
): ProjectFolderArgs<'write_file'> | null =>
  isCallOf('write_file', tool)
    ? (PROJECT_FOLDER_ACTIONS.write_file.args.safeParse(args).data ?? null)
    : null;

/** The command line a plugin's call runs; `null` for any other action. */
export const commandOf = (tool: string, args: unknown): string | null =>
  isCallOf('run_program', tool)
    ? (PROJECT_FOLDER_ACTIONS.run_program.args.safeParse(args).data?.command ??
      null)
    : null;

/** A path or a command as a row; `labels` — the catalogue's names of the action's arguments. */
export const codeRow = (
  key: 'path' | 'command',
  text: string,
  labels: Readonly<Record<string, string>> = {},
): ValueRow => ({
  key,
  label: labels[key] ?? key,
  value: { kind: 'code', text },
});

export type FolderResult =
  /** The change stands in the details whatever the call's outcome, so its result adds nothing. */
  | { kind: 'edit' }
  /** The text of a file or of a result too long to parse, as it came. */
  | { kind: 'text'; text: string }
  /** One line per found file or per line of a file that holds the text. */
  | { kind: 'found'; lines: string[]; incomplete: boolean }
  /** `cut` — `output` is only the last part of what the program printed. */
  | { kind: 'program'; exitCode: number | null; output: string; cut?: boolean };

/**
 * What a call of the project folder's plugin returned, for the call's details; `null` — its result reads as any other
 * tool's. A program's exit code and output come with its error too.
 */
export function folderResultOf(
  tool: string,
  succeeded: boolean,
  result: unknown,
): FolderResult | null {
  if (typeof result !== 'string') return null;
  if (isCallOf('run_program', tool)) {
    const ended = PROJECT_FOLDER_ACTIONS.run_program.value.safeParse(
      parsedResult(result),
    );

    return ended.success
      ? { kind: 'program', ...ended.data }
      : { kind: 'text', text: result };
  }
  if (!succeeded) return null;
  if (isCallOf('write_file', tool)) return { kind: 'edit' };
  if (isCallOf('read_file', tool)) return { kind: 'text', text: result };
  if (!isCallOf('find_files', tool)) return null;

  const found = PROJECT_FOLDER_ACTIONS.find_files.value.safeParse(
    parsedResult(result),
  );

  if (!found.success) return null;

  return {
    kind: 'found',
    lines: found.data.files.map(({ path, match }) =>
      match === undefined ? path : `${path}:${match.line}: ${match.text}`,
    ),
    incomplete: found.data.incomplete,
  };
}

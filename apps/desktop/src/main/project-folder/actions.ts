import { z } from 'zod';

import {
  PROJECT_FOLDER_ACTIONS,
  type DesktopCommandResult,
  type ProjectFolderAction,
  type ProjectFolderValue,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

import { failureText } from './action-error';
import type { ActionRun } from './action-run';
import { addFile } from './add-file';
import { findGit, listChanges } from './changes';
import { readFolderFile, writeFolderFile } from './files';
import { findFiles } from './find-files';
import { runProcess } from './process';
import { outputTail, readOutput } from './program-output';

const success = <Action extends ProjectFolderAction>(
  value: ProjectFolderValue<Action>,
): DesktopCommandResult => ({ outcome: 'success', value });

async function runProgram(
  command: string,
  run: ActionRun,
): Promise<DesktopCommandResult> {
  // The Windows shell would run the first line alone and say nothing of the others.
  if (/[\r\n]/.test(command.trim())) {
    return { outcome: 'tool_error', text: 'The command must be one line.' };
  }

  const tail = outputTail();

  const { exitCode, timedOut } = await runProcess(
    { file: command.trim(), onOutput: tail.add },
    run,
  );

  run.logger.info('program ended', { exitCode, timedOut });

  const value: ProjectFolderValue<'run_program'> = {
    exitCode,
    output: await readOutput(tail.read()),
  };

  if (exitCode === 0) return success<'run_program'>(value);

  return {
    outcome: 'tool_error',
    text: JSON.stringify(value),
    ...(timedOut && { timedOut }),
  };
}

async function perform(
  action: ProjectFolderAction,
  args: unknown,
  run: ActionRun,
  send: AskServer,
): Promise<DesktopCommandResult> {
  const { folder } = run;
  const schemas = PROJECT_FOLDER_ACTIONS;

  switch (action) {
    case 'find_files':
      return success<'find_files'>(
        await findFiles(schemas.find_files.args.parse(args), run),
      );
    case 'read_file':
      return success<'read_file'>(
        await readFolderFile(folder, schemas.read_file.args.parse(args)),
      );
    case 'write_file':
      return success<'write_file'>(
        await writeFolderFile(folder, schemas.write_file.args.parse(args)),
      );
    case 'run_program':
      return runProgram(schemas.run_program.args.parse(args).command, run);
    case 'add_file': {
      const file = await addFile(schemas.add_file.args.parse(args), run, send);
      return { outcome: 'success', value: file, fileId: file.id };
    }
    case 'list_changes': {
      const git = await findGit();
      if (git === undefined) {
        return { outcome: 'refused', reason: 'program_missing', detail: 'git' };
      }

      return success<'list_changes'>(await listChanges(git, run));
    }
  }
}

/** Runs an action in the project's folder. Rejects when nobody waits for it any more and on a defect of the app. */
export async function runFolderAction(
  { action, args }: { action: ProjectFolderAction; args: unknown },
  run: ActionRun,
  send: AskServer,
): Promise<DesktopCommandResult> {
  try {
    return await perform(action, args, run, send);
  } catch (error) {
    run.signal.throwIfAborted();

    const text =
      error instanceof z.ZodError
        ? 'The arguments do not fit the action.'
        : failureText(error);

    if (text === undefined) throw error;

    return { outcome: 'tool_error', text };
  }
}

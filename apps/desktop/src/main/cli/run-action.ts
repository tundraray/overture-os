import { z } from 'zod';

import {
  isProjectFolderAction,
  pluginActionToolName,
  type DesktopCommandResult,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';
import type { ActionRun } from '../project-folder/action-run';
import { runFolderAction } from '../project-folder/actions';
import { folderOpens } from '../project-folder/folder-path';

import type { CallResult, CliTurnRun } from './adapter';
import { holdsZero, textPart } from './event-text';

const failed = (text: string): CallResult => ({
  outcome: 'error',
  ...textPart(text),
});

function resultOf(result: DesktopCommandResult): CallResult {
  switch (result.outcome) {
    case 'refused':
      return failed(
        `The action did not run: ${[result.reason, result.detail].filter(Boolean).join(' ')}.`,
      );
    case 'tool_error':
      return {
        ...failed(result.text),
        ...(result.timedOut && { timedOut: true }),
      };
    case 'success': {
      const { value, fileId } = result;
      return {
        outcome: 'success',
        ...textPart(typeof value === 'string' ? value : JSON.stringify(value)),
        ...(fileId !== undefined && { fileId }),
      };
    }
  }
}

/** Runs an action of a plugin a CLI has called in the folder of its conversation. */
export async function runAction(
  {
    name,
    argsSchema,
    timeoutSeconds,
    action: { plugin },
  }: CliTurnRun['actions'][number],
  args: Record<string, unknown>,
  run: Omit<ActionRun, 'deadline'>,
  send: AskServer,
): Promise<CallResult> {
  const { folder, signal, logger } = run;
  const startedAt = Date.now();

  async function perform(): Promise<CallResult> {
    if (holdsZero(args)) {
      return failed('The arguments hold a zero character. Call without it.');
    }

    const { error } = z.fromJSONSchema(argsSchema).safeParse(args);
    if (error) {
      return failed(
        `The arguments do not fit the action:\n${z.prettifyError(error)}`,
      );
    }

    const action = name.slice(pluginActionToolName(plugin.key, '').length);
    if (!isProjectFolderAction(action)) {
      return failed('This version of the desktop app has no such action.');
    }
    if (!(await folderOpens(folder))) {
      return failed('The folder of the conversation does not open.');
    }

    return resultOf(
      await runFolderAction(
        { action, args },
        { ...run, deadline: startedAt + timeoutSeconds * 1000 },
        send,
      ),
    );
  }

  let result: CallResult;

  try {
    result = await perform();
  } catch (error) {
    if (signal.aborted) {
      result = { outcome: 'interrupted', text: '', cut: false };
    } else {
      // The message may hold a path or a command.
      const { name: errorName, code } = error as NodeJS.ErrnoException;
      logger.error('cli action broken', { errorName, code });
      result = failed('The desktop app could not do this.');
    }
  }

  logger.info('cli action ended', {
    outcome: result.outcome,
    durationMs: Date.now() - startedAt,
  });

  return result;
}

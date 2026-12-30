import {
  isProjectFolderAction,
  type DesktopCommand,
  type DesktopCommandResult,
} from '@overture-os/contracts';
import type { AskServer, CommandRun } from './command-channel';
import { readProject } from './employee-projects';
import { actionsAvailability, runFolderAction } from './project-folder/actions';

/** The answer to what this version of the app does not carry out. */
const OUTDATED = { outcome: 'refused', reason: 'desktop_outdated' } as const;

async function runAction(
  {
    action,
    args,
    projectId,
  }: { action: string; args: Record<string, unknown>; projectId: string },
  run: CommandRun,
  { userId, send }: { userId: string; send: AskServer },
): Promise<DesktopCommandResult> {
  const { folder } = await readProject(userId, projectId);
  // The folder and the programs may have changed since the agent was offered the action.
  const { [action]: now } = await actionsAvailability([action], { folder });
  if (now && !now.available)
    return { outcome: 'refused', reason: now.reason, detail: now.detail };
  if (folder === null || !isProjectFolderAction(action))
    throw new Error('An action without its folder counts as available');
  return runFolderAction({ action, args }, { ...run, folder }, send);
}

/** Carries out a command of the server for the signed-in employee. */
export async function runCommand(
  command: DesktopCommand,
  run: CommandRun,
  employee: { userId: string; send: AskServer },
): Promise<DesktopCommandResult> {
  switch (command.kind) {
    case 'availability': {
      const { actions, projectId, placeId } = command.body;
      if (placeId !== undefined) return OUTDATED;
      const project =
        projectId === null
          ? null
          : await readProject(employee.userId, projectId);
      return {
        outcome: 'success',
        value: await actionsAvailability(actions, project),
      };
    }
    case 'action':
      return command.body.placeId === undefined
        ? runAction(command.body, run, employee)
        : OUTDATED;
    case 'cli_turn':
    case 'cli_answer':
      return OUTDATED;
  }
}

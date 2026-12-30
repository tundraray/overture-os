import {
  isProjectFolderAction,
  type DesktopCommand,
  type DesktopCommandResult,
} from '@overture-os/contracts';
import type { CommandRun } from './command-channel';
import { readProject } from './employee-projects';
import { actionsAvailability, runFolderAction } from './project-folder/actions';
import type { SendToServer } from './project-folder/add-file';

type ActionBody = Extract<DesktopCommand, { kind: 'action' }>['body'];

async function runAction(
  { action, args, projectId }: ActionBody,
  run: CommandRun,
  { userId, send }: { userId: string; send: SendToServer },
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
  employee: { userId: string; send: SendToServer },
): Promise<DesktopCommandResult> {
  switch (command.kind) {
    case 'availability': {
      const { actions, projectId } = command.body;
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
      return runAction(command.body, run, employee);
  }
}

import {
  isProjectFolderAction,
  type DesktopCommand,
  type DesktopCommandResult,
} from '@overture-os/contracts';
import { placeOf } from './cli/place';
import type { Employee } from './cli/turn';
import type { Turns } from './cli/turns';
import type { CommandRun } from './command-channel';
import { readProject } from './employee-projects';
import { actionsAvailability, runFolderAction } from './project-folder/actions';

/** The signed-in employee: whose folders, whose session, whose turns of the CLIs. */
type CommandEmployee = Employee & { turns: Turns };

/** The folder of the conversation whose CLI asks, otherwise the project's; `null` — none on this computer. */
const folderOf = async (
  { projectId, placeId }: { projectId: string | null; placeId?: string },
  userId: string,
): Promise<string | null> => {
  if (placeId !== undefined) return placeOf(userId, placeId);
  return projectId === null
    ? null
    : (await readProject(userId, projectId)).folder;
};

async function runAction(
  body: Extract<DesktopCommand, { kind: 'action' }>['body'],
  run: CommandRun,
  { userId, send }: Employee,
): Promise<DesktopCommandResult> {
  const { action, args } = body;
  const folder = await folderOf(body, userId);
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
  { turns, ...employee }: CommandEmployee,
): Promise<DesktopCommandResult> {
  switch (command.kind) {
    case 'availability': {
      const { body } = command;
      const aboutFolder = body.projectId !== null || body.placeId !== undefined;
      return {
        outcome: 'success',
        value: await actionsAvailability(
          body.actions,
          aboutFolder
            ? { folder: await folderOf(body, employee.userId) }
            : null,
        ),
      };
    }
    case 'action':
      return runAction(command.body, run, employee);
    case 'cli_turn':
      return {
        outcome: 'success',
        value: await turns.run(command.body, run.signal, employee),
      };
    case 'cli_answer':
      return { outcome: 'success', value: turns.answer(command.body) };
  }
}

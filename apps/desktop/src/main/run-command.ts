import {
  isProjectFolderAction,
  type DesktopCommand,
  type DesktopCommandResult,
} from '@overture-os/contracts';

import type { Conversations } from './cli/conversations';
import type { AskServer, CommandRun } from './command-channel';
import { readProject } from './employee-projects';
import { runFolderAction } from './project-folder/actions';
import { folderOpens } from './project-folder/folder-path';

/** The signed-in employee: whose folders, whose session, whose conversations with the CLIs. */
type Employee = {
  userId: string;
  send: AskServer;
  conversations: Conversations;
};

async function runAction(
  body: Extract<DesktopCommand, { kind: 'action' }>['body'],
  run: CommandRun,
  { userId, send }: Employee,
): Promise<DesktopCommandResult> {
  const { action, args, projectId } = body;
  if (!isProjectFolderAction(action)) {
    return { outcome: 'refused', reason: 'desktop_outdated' };
  }

  const { folder } = await readProject(userId, projectId);
  if (folder === null) {
    return { outcome: 'refused', reason: 'folder_not_chosen' };
  }
  if (!(await folderOpens(folder))) {
    return { outcome: 'refused', reason: 'folder_unavailable' };
  }

  return runFolderAction({ action, args }, { ...run, folder }, send);
}

/** Carries out a command of the server for the signed-in employee. */
export async function runCommand(
  command: DesktopCommand,
  run: CommandRun,
  employee: Employee,
): Promise<DesktopCommandResult> {
  switch (command.kind) {
    case 'action':
      return runAction(command.body, run, employee);
    case 'cli': {
      const { conversations } = employee;
      return command.body.do === 'message'
        ? conversations.take(command.body, run.signal)
        : {
            outcome: 'success',
            value: conversations.stop(command.body.conversationId),
          };
    }
  }
}

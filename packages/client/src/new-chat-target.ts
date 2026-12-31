import { NEW_THREAD_TARGET, type SeedTarget } from './composer-seed';
import { projectPath } from './message-path';
import type { ShellRoute } from './shell-route';

const PROJECT_TARGET_PREFIX = 'project:';

/** The new chat of a project's page: its field, choices and panel are kept apart from every other new chat. */
export const projectTarget = (projectId: string): SeedTarget =>
  `${PROJECT_TARGET_PREFIX}${projectId}`;

/** The project of a new chat; `null` outside projects. */
export const projectIdOfTarget = (target: SeedTarget): string | null =>
  target.startsWith(PROJECT_TARGET_PREFIX)
    ? target.slice(PROJECT_TARGET_PREFIX.length)
    : null;

/** Whether the target's conversation is not created yet: "New chat" or a project's page. */
export const isNewChatTarget = (target: SeedTarget): boolean =>
  target === NEW_THREAD_TARGET || projectIdOfTarget(target) !== null;

/** The page whose field writes to the new chat. */
export function newChatPath(target: SeedTarget): string {
  const projectId = projectIdOfTarget(target);
  return projectId === null ? '/' : projectPath(projectId);
}

/** The new chat a page starts; `undefined` for a conversation and for a page without a message field. */
export function newChatTargetOf(route: ShellRoute): SeedTarget | undefined {
  if (route.kind === 'project') return projectTarget(route.projectId);

  return route.kind === 'chat' && route.threadId === undefined
    ? NEW_THREAD_TARGET
    : undefined;
}

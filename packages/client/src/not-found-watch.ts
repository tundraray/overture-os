import type { Project } from '@overture-os/contracts';

import { onNotFound, type NotFoundListener } from './api-request';
import type { FeedStore } from './feed-store';
import type { ListIndex } from './list-index';
import {
  isConversationShown,
  isProjectShown,
  type ShellStatusStore,
} from './shell-status-store';

const THREAD_API_PATH = /^\/api\/threads\/([^/?]+)/;
const PROJECT_API_PATH = /^\/api\/projects\/([^/?]+)/;

/** A part of a conversation that may be missing from an open one, and is missing with a closed one. */
const PART_NOT_FOUND: ReadonlySet<string | undefined> = new Set([
  'AGENT_NOT_FOUND',
  'TRAINING_NOT_FOUND',
]);

type NotFoundWatchDeps = {
  status: ShellStatusStore;
  /** The conversation's store, when this tab holds one. */
  feedOf: (threadId: string) => FeedStore | undefined;
  /** The conversations on screen: the main one and the one beside it. */
  openThreadIds: () => readonly string[];
  /** The assistant's conversation before its first message is unknown to the server and stays open. */
  isAssistant: (threadId: string) => Promise<boolean>;
  refreshProjects: () => void;
};

/**
 * Takes a conversation or a project off the screen once any request answers that it is not found. An answer about a
 * part of a conversation reads the open ones again: that read tells a closed conversation from an open one that has
 * lost the part.
 */
export function watchNotFound({
  status,
  feedOf,
  openThreadIds,
  isAssistant,
  refreshProjects,
}: NotFoundWatchDeps): () => void {
  const closeThread = async (threadId: string): Promise<void> => {
    if (await isAssistant(threadId)) return;

    const state = status.getState();
    const view = feedOf(threadId)?.getState().view ?? null;
    // A conversation created here is `ready` and unknown to the server until its first message.
    if (view === null && state.history[threadId] === 'ready') return;
    if (!isConversationShown(state, threadId)) return;

    state.setHistory(threadId, 'not_found');
    // A closed project takes its conversations with it.
    if (view?.kind === 'thread' && view.projectId !== null) refreshProjects();
  };

  const listener: NotFoundListener = ({ path, code }) => {
    if (code === 'THREAD_NOT_FOUND') {
      const threadId = THREAD_API_PATH.exec(path)?.[1];
      if (threadId !== undefined) void closeThread(threadId);

      return;
    }
    if (code === 'PROJECT_NOT_FOUND') {
      const projectId = PROJECT_API_PATH.exec(path)?.[1];
      if (projectId === undefined) return;

      const state = status.getState();
      if (!isProjectShown(state, projectId)) return;

      state.setProjectClosed(projectId, true);
      refreshProjects();
      return;
    }
    if (!PART_NOT_FOUND.has(code)) return;

    for (const threadId of openThreadIds()) {
      const feed = feedOf(threadId);
      if (feed?.getState().view != null) void feed.load();
    }
  };

  return onNotFound(listener);
}

/**
 * The list of projects tells what is open to the user: a project that left it is closed, one that is in it is open. The
 * conversations found closed and those of a project open again are read anew.
 */
export function followProjects({
  projects,
  status,
  feedOf,
}: Pick<NotFoundWatchDeps, 'status' | 'feedOf'> & {
  projects: ListIndex<Project>;
}): void {
  projects.subscribe(({ records }, before) => {
    if (records === null || records === before.records) return;

    const {
      setProjectClosed,
      closedProjects,
      projectOf,
      history,
      forgetThread,
    } = status.getState();

    for (const id of before.records?.keys() ?? []) {
      if (!records.has(id)) setProjectClosed(id, true);
    }

    for (const id of Object.keys(closedProjects)) {
      if (records.has(id)) setProjectClosed(id, false);
    }

    for (const [threadId, state] of Object.entries(history)) {
      const projectId = projectOf[threadId] ?? null;

      const reopened =
        projectId !== null &&
        projectId in closedProjects &&
        records.has(projectId);

      if (state !== 'not_found' && !reopened) continue;

      const feed = feedOf(threadId);
      if (feed === undefined) forgetThread(threadId);
      else void feed.load();
    }
  });
}

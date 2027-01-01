'use client';

import { createContext, useContext } from 'react';

import type { AgentTasksView, SessionTaskView } from '@overture-os/contracts';

import type { PlanTodo } from '../../elements';
import type { Resource } from '../index';

/** The conversation's own task list as the panel's tab «Plan», its menu «+» and the feed's plan card read it. */
export type ChatTasks = {
  tasks: Resource<AgentTasksView>;
  /** «Plan» is in the menu «+»: it comes with the conversation's first task and stays. */
  tabShown: boolean;
};

/**
 * The task list of the conversation whose feed it surrounds: the shell fills it for the main
 * conversation, the beside conversation's tab for its own, so the list is read once per conversation (Invariant 2).
 */
export const ChatTasksContext = createContext<ChatTasks | null>(null);

/** The task list of the surrounding conversation; a feed without its owner is a programming error. */
export function useChatTasksContext(): ChatTasks {
  const chatTasks = useContext(ChatTasksContext);
  if (chatTasks === null) {
    throw new Error('useChatTasksContext must be used inside ChatTasksContext');
  }

  return chatTasks;
}

/**
 * A session's tasks as the plan element's rows: by number; the label is the subject, or the in-progress text of a task
 * in work when the agent gave one; the number does not show.
 */
export const planTodos = (tasks: readonly SessionTaskView[]): PlanTodo[] =>
  [...tasks]
    .sort((a, b) => a.id - b.id)
    .map((task) => ({
      id: String(task.id),
      label:
        task.status === 'in_progress' && task.progressLabel !== null
          ? task.progressLabel
          : task.subject,
      status: task.status,
      description: task.description,
    }));

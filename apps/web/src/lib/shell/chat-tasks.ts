import { createContext, useContext } from 'react';
import { useTranslations } from 'next-intl';
import {
  type AgentTasksView,
  attemptTaskOf,
  requestedFixOf,
  type SessionTaskView,
  TEST_RUN_TASK_SUBJECTS,
  TRAINING_TASK_SUBJECTS,
} from '@overture-os/contracts';
import type { PlanTodo } from '@/components/assistant-ui/elements/plan';
import type { Resource } from '@/hooks/use-resource';

/** The conversation's own task list as the panel's tab «Plan», its menu «+» and the feed's plan card read it. */
export type ChatTasks = {
  /** The conversation's root; null off a conversation and before its first read. */
  rootAgentId: string | null;
  tasks: Resource<AgentTasksView>;
  /** «Plan» is in the menu «+»: it comes with the conversation's first task and stays (feed-widgets FW-01). */
  tabShown: boolean;
};

/**
 * The task list of the conversation whose feed it surrounds (chat-elements KD-2): the shell fills it for the main
 * conversation, the beside conversation's tab for its own, so the list is read once per conversation (Invariant 2).
 */
export const ChatTasksContext = createContext<ChatTasks | null>(null);

/** The task list of the surrounding conversation; a feed without its owner is a programming error. */
export function useChatTasksContext(): ChatTasks {
  const chatTasks = useContext(ChatTasksContext);
  if (chatTasks === null)
    throw new Error('useChatTasksContext must be used inside ChatTasksContext');
  return chatTasks;
}

/** The key of `subjects` whose text is `subject`; `undefined` — none. */
function keyOf<K extends string>(
  subjects: Record<K, string>,
  subject: string,
): K | undefined {
  const isKey = (key: string): key is K => Object.hasOwn(subjects, key);
  return Object.keys(subjects)
    .filter(isKey)
    .find((key) => subjects[key] === subject);
}

/**
 * A task's subject in the page's language: a task the platform wrote for the trainer of a test run or a training by the
 * catalogue, any other as it is stored.
 */
export function useTaskSubject(): (subject: string) => string {
  const tTestRun = useTranslations('chat.testRun.tasks');
  const tTraining = useTranslations('chat.training.tasks');
  return (subject) => {
    const fix = requestedFixOf(subject);
    if (fix !== null) return tTestRun('requestedFix', { fix });
    const attempt = attemptTaskOf(subject);
    if (attempt !== null)
      return tTraining(attempt.kind, { attempt: attempt.attempt });
    const testRunKey = keyOf(TEST_RUN_TASK_SUBJECTS, subject);
    if (testRunKey !== undefined) return tTestRun(testRunKey);
    const trainingKey = keyOf(TRAINING_TASK_SUBJECTS, subject);
    return trainingKey === undefined ? subject : tTraining(trainingKey);
  };
}

/**
 * A session's tasks as the plan element's rows: by number; the label is the subject in the page's language, or the
 * in-progress text of a task in work when the agent gave one; the number does not show.
 */
export function usePlanTodos(): (
  tasks: readonly SessionTaskView[],
) => PlanTodo[] {
  const taskSubject = useTaskSubject();
  return (tasks) =>
    [...tasks]
      .sort((a, b) => a.id - b.id)
      .map((task) => ({
        id: String(task.id),
        label:
          task.status === 'in_progress' && task.progressLabel !== null
            ? task.progressLabel
            : taskSubject(task.subject),
        status: task.status,
        description: task.description,
      }));
}

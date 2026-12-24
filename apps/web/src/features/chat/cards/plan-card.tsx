'use client';

import { ListTodo } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PlanCompact } from '@/components/assistant-ui/elements/plan';
import { Skeleton } from '@/components/ui/skeleton';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import type { PlanCardData } from '@/features/chat/feed/to-feed';
import {
  useChatTasksContext,
  usePlanTodos,
  useTaskSubject,
} from '@/lib/shell/chat-tasks';

/** compact-card.md, part 5: five tasks show, the rest fold under «N more». */
const PLAN_CARD_VISIBLE_TASKS = 5;

/**
 * The plan card on the place of the turn's first task-list call (compact-card.md, «План»; chat-elements EL-11, KD-2):
 * the conversation's current list from the feed owner's context, so every plan card of the conversation shows the same
 * list and changes with it; «Открыть» selects the tab «Plan», also when the list did not read, wherever the tab is.
 */
export function PlanCard({ onOpen }: { data: PlanCardData; onOpen: OpenCard }) {
  const t = useTranslations('chat.planCard');
  const tViews = useTranslations('shell.panel.views');
  const planTodos = usePlanTodos();
  const taskSubject = useTaskSubject();
  const { tasks } = useChatTasksContext();
  // A test run's or a training's own conversation has no tab «Plan» (KD-6): its card opens nothing.
  const runRoot = useFeedSelector(
    (state) => state.view?.training?.isRoot === true,
    false,
  );
  const open = runRoot ? null : onOpen;
  const list = tasks.data?.tasks;
  const name = tViews('tasks');
  if (list === undefined) {
    const failed = tasks.status === 'error';
    return (
      <CompactCard
        Icon={ListTodo}
        name={name}
        line={failed ? t('failed') : null}
        state={failed ? 'failed' : 'loading'}
        onOpen={open}
      >
        {!failed && <Skeleton className="ms-6 mt-1.5 h-3 w-1/2" />}
      </CompactCard>
    );
  }
  const done = list.filter((task) => task.status === 'completed').length;
  const current = [...list]
    .sort((a, b) => a.id - b.id)
    .find((task) => task.status === 'in_progress');
  const line =
    list.length === 0
      ? t('empty')
      : current === undefined
        ? t('progress', { done, total: list.length })
        : t('progressNow', {
            done,
            total: list.length,
            subject: taskSubject(current.subject),
          });
  return (
    <CompactCard Icon={ListTodo} name={name} line={line} onOpen={open}>
      {list.length > 0 && (
        <PlanCompact
          todos={planTodos(list)}
          maxVisibleTodos={PLAN_CARD_VISIBLE_TASKS}
          className="ms-5"
        />
      )}
    </CompactCard>
  );
}

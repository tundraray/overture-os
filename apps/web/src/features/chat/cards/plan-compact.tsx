'use client';

import { ListTodo } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { SessionTaskView } from '@overture-os/contracts';
import { TaskStatusGlyph } from '@/components/agent-status';
import { Skeleton } from '@/components/ui/skeleton';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import type { PlanCardData } from '@/features/chat/feed/to-feed';
import { useChatTasksContext } from '@/lib/shell/chat-tasks';
import { cn } from '@/lib/utils';

/** compact-card.md, part 5: no more than five task rows. */
const SHOWN_TASKS = 5;

/**
 * The task rows a plan card shows (compact-card.md, part 5): by number; past five, done tasks hide first, from the
 * earliest, then the extra ones from the end.
 */
function shownTasks(tasks: readonly SessionTaskView[]): SessionTaskView[] {
  const ordered = [...tasks].sort((a, b) => a.id - b.id);
  let doneToHide = Math.max(0, ordered.length - SHOWN_TASKS);
  return ordered
    .filter((task) => {
      if (doneToHide === 0 || task.status !== 'completed') return true;
      doneToHide -= 1;
      return false;
    })
    .slice(0, SHOWN_TASKS);
}

/**
 * The plan card on the place of the turn's first task-list call (compact-card.md, «План»; chat-elements EL-11, KD-2):
 * the conversation's current list from the feed owner's context, so every plan card of the conversation shows the same
 * list and changes with it; «Открыть» selects the tab «Plan», also when the list did not read, wherever the tab is.
 */
export function PlanCompact({
  onOpen,
}: {
  data: PlanCardData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat.planCard');
  const tViews = useTranslations('shell.panel.views');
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
            subject: current.subject,
          });
  const shown = shownTasks(list);
  const rest = list.length - shown.length;
  return (
    <CompactCard Icon={ListTodo} name={name} line={line} onOpen={open}>
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col ps-6">
          {shown.map((task) => (
            <li
              key={task.id}
              className="flex h-6 min-w-0 items-center gap-1.5 text-ui"
            >
              <TaskStatusGlyph status={task.status} />
              <span
                title={task.subject}
                className={cn(
                  'min-w-0 truncate',
                  task.status === 'completed'
                    ? 'text-muted-foreground'
                    : 'text-foreground',
                )}
              >
                {task.subject}
              </span>
            </li>
          ))}
        </ul>
      )}
      {rest > 0 && (
        <p className="text-muted-foreground ps-6 text-caption">
          {t('more', { count: rest })}
        </p>
      )}
    </CompactCard>
  );
}

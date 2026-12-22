'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type {
  TrackerTaskStatus,
  TrackerTaskSummary,
} from '@overture-os/contracts';
import { ConversationStateLabel } from '@/components/agent-status';
import { ShellLink } from '@/components/shell-link';
import { Skeleton } from '@/components/ui/skeleton';
import { useShellServices } from '@/lib/shell/shell-services';
import { formatDay, localDate } from '@/i18n/formats';
import { isNotFound } from '@/lib/admin-errors';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { trackerTaskPath } from '@/lib/shell-route';
import { startTimer } from '@/lib/timer';
import { cn } from '@/lib/utils';
import { boardColumns, type PendingMove } from './board-columns';
import { isOverdue } from './overdue';
import { TaskParentPrefix } from './task-row-parts';
import { TaskSummaryName } from './task-summary-name';
import { trackerApi } from './tracker-api';
import { describeTrackerError } from './tracker-errors';
import {
  TrackerDueIcon,
  TrackerPriorityIcon,
  TrackerSubtaskCount,
} from './tracker-fields';
import { TrackerLabelsText } from './tracker-labels';
import { TrackerStatusGlyph, TrackerStatusSelect } from './tracker-status';
import {
  BOARD_CARD_ATTRIBUTE,
  BOARD_COLUMN_ATTRIBUTE,
  useBoardDrag,
  type BoardDrag,
} from './use-board-drag';

/**
 * The columns' row (tracker-board.md, UXRD Responsive Behavior): columns share the width and are never narrower
 * than 200 px, the area scrolls sideways when six do not fit; below 640 px a column is the area's width minus 48 px
 * and the scroll stops at a column's start. The row fills the page's height, and each column with it, so a release
 * below a short column's last card still lands in that column.
 */
const COLUMNS =
  'grid flex-1 grid-flow-col auto-cols-[minmax(12.5rem,1fr)] gap-3 overflow-x-auto pb-2 max-sm:snap-x max-sm:snap-mandatory max-sm:auto-cols-[calc(100%-3rem)]';

const COLUMN =
  'flex min-h-30 snap-start flex-col rounded-lg bg-surface-recessed p-2';

/** The part of a card that holds focus, found again after the card moved to another column (DD §Risks). */
type CardPart = 'link' | 'status';

type FocusedCard = { taskId: string; part: CardPart };

/** A move on screen until the list's next answer: `over` — the answer it was made over (KD-3). */
type Pending = PendingMove & {
  saving: boolean;
  over: readonly TrackerTaskSummary[];
};

/**
 * TX-05 «Задачи» as a board (tracker-board.md): six columns of the list's answer by status. Picking a status on a
 * card moves it: the card stands in its new column at once, MC-10 is announced, the status is saved and the list
 * read again (Flow 1). The pending status lasts until that answer, so a refusal brings the card back, or takes it
 * away when the task is gone. Focus on a card follows it into its new column, after the user's move or an
 * agent's report (DD §Risks).
 */
export function TaskBoard({
  tasks,
  onMoved,
}: {
  tasks: readonly TrackerTaskSummary[];
  /** Reads the list again. */
  onMoved: () => void;
}) {
  const t = useTranslations('tracker');
  const tErrors = useTranslations('errors');
  const { announcer } = useShellServices();
  const [pending, setPending] = useState<Pending | null>(null);
  const current = pending !== null && pending.over === tasks ? pending : null;
  const boardRef = useRef<HTMLElement>(null);
  const focused = useRef<FocusedCard | null>(null);

  // A moved card is a new element in another column: focus lost with the old one goes to the same part of it.
  useLayoutEffect(() => {
    const card = focused.current;
    const active = document.activeElement;
    if (card === null || (active !== null && active !== document.body)) return;
    const part = boardRef.current?.querySelector(
      `[data-task-id="${CSS.escape(card.taskId)}"][data-card-part="${card.part}"]`,
    );
    // The status part wraps its menu's button.
    const target = card.part === 'link' ? part : part?.querySelector('button');
    if (target instanceof HTMLElement) target.focus();
  });

  const onFocus = (event: FocusEvent<HTMLElement>): void => {
    const part = event.target.closest<HTMLElement>('[data-card-part]');
    const taskId = part?.dataset.taskId;
    const cardPart = part?.dataset.cardPart;
    if (taskId !== undefined && (cardPart === 'link' || cardPart === 'status'))
      focused.current = { taskId, part: cardPart };
  };

  const onBlur = (event: FocusEvent<HTMLElement>): void => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    const left = event.target;
    // Focus left the board on its own; a card taken off the screen by a render does not count, its focus is kept.
    setTimeout(() => {
      if (left.isConnected) focused.current = null;
    });
  };

  async function move(
    task: TrackerTaskSummary,
    status: TrackerTaskStatus,
  ): Promise<void> {
    focused.current = { taskId: task.id, part: 'status' };
    setPending({ taskId: task.id, status, saving: true, over: tasks });
    announcer.getState().announce('tracker.board.moved', {
      title: task.title,
      status: { message: `tracker.status.${status}` },
    });
    // The moved card waits in its new column for the next read; a refused one goes back at once.
    const settle = (next: (pending: Pending) => Pending | null): void =>
      setPending((previous) =>
        previous?.taskId === task.id ? next(previous) : previous,
      );
    const durationMs = startTimer();
    const fields = () => ({
      taskId: task.id,
      parentId: task.parent?.id ?? null,
      fields: ['status'],
      durationMs: durationMs(),
    });
    try {
      await trackerApi.update(task.id, { status });
      logger.info('tracker: card moved', fields());
      settle((pending) => ({ ...pending, saving: false }));
    } catch (cause) {
      settle(() => null);
      logger.warn('tracker: move refused', {
        ...fields(),
        ...describeApiError(cause),
      });
      toast.error(
        isNotFound(cause)
          ? t('board.gone', { title: task.title })
          : describeTrackerError(tErrors, cause, { where: 'move' }).text,
      );
    } finally {
      onMoved();
    }
  }

  const columns = boardColumns(tasks, current);
  const statusOf = (taskId: string): TrackerTaskStatus | undefined =>
    columns.find((column) => column.tasks.some((task) => task.id === taskId))
      ?.status;
  const { drag, ghostRef, onPointerDown } = useBoardDrag({
    boardRef,
    statusOf,
    onDrop: (taskId, status) => {
      const task = tasks.find((candidate) => candidate.id === taskId);
      if (task !== undefined) void move(task, status);
    },
  });
  const dragged =
    drag === null ? undefined : tasks.find((task) => task.id === drag.taskId);

  const today = localDate(new Date());
  return (
    <>
      <section
        ref={boardRef}
        aria-label={t('board.label')}
        onFocus={onFocus}
        onBlur={onBlur}
        onPointerDown={onPointerDown}
        className={COLUMNS}
      >
        {columns.map((column) => (
          <BoardColumnView
            key={column.status}
            status={column.status}
            count={column.tasks.length}
            over={drag?.over === column.status}
          >
            {column.tasks.map((task) => (
              <BoardCard
                key={task.id}
                task={task}
                status={column.status}
                saving={current?.taskId === task.id && current.saving}
                dragged={drag?.taskId === task.id}
                today={today}
                onMove={(status) => void move(task, status)}
              />
            ))}
          </BoardColumnView>
        ))}
      </section>
      {drag !== null &&
        dragged !== undefined &&
        createPortal(
          <CardCopy drag={drag} ghostRef={ghostRef}>
            <BoardCard
              task={dragged}
              status={statusOf(dragged.id) ?? dragged.status}
              saving={false}
              dragged={false}
              today={today}
              onMove={() => undefined}
            />
          </CardCopy>,
          document.body,
        )}
    </>
  );
}

/**
 * tracker-board.md «Тащат карточку»: the copy of the dragged card that follows the pointer, with a shadow, at the
 * place on the card the pointer took it by. The drag moves it without a render; under reduced motion there is none.
 */
function CardCopy({
  drag,
  ghostRef,
  children,
}: {
  drag: BoardDrag;
  ghostRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  return (
    <div
      ref={ghostRef}
      aria-hidden
      inert
      className="pointer-events-none fixed top-0 left-0 z-50 motion-reduce:hidden"
      style={{
        width: drag.width,
        marginLeft: -drag.offsetX,
        marginTop: -drag.offsetY,
        transform: `translate(${drag.x}px, ${drag.y}px)`,
      }}
    >
      <ul className="rounded-lg shadow-md">{children}</ul>
    </div>
  );
}

/** A column: the `h2` "{status} · {N}" and its cards' list, or "No tasks" (tracker-board.md, Anatomy 1). */
function BoardColumnView({
  status,
  count,
  over,
  children,
}: {
  status: TrackerTaskStatus;
  count: number;
  /** A card dragged over the column would move here (tracker-board.md, «Приёмник»). */
  over: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('tracker');
  const headingId = useId();
  return (
    <div
      {...{ [BOARD_COLUMN_ATTRIBUTE]: status }}
      className={cn(COLUMN, over && 'bg-state-hover')}
    >
      <h2
        id={headingId}
        className="mb-2 flex h-7 shrink-0 items-center gap-1 text-ui text-foreground"
      >
        <TrackerStatusGlyph status={status} />
        <span className="truncate">
          {t.rich('board.column', {
            status: t(`status.${status}`),
            count,
            muted: (chunks) => (
              <span className="text-muted-foreground tabular-nums">
                {chunks}
              </span>
            ),
          })}
        </span>
      </h2>
      {count === 0 ? (
        <p className="py-2 text-center text-caption text-subtle-foreground">
          {t('board.empty')}
        </p>
      ) : (
        <ul aria-labelledby={headingId} className="flex flex-col gap-2">
          {children}
        </ul>
      )}
    </div>
  );
}

/**
 * TX-06, tracker-board.md Anatomy 2–8: the parent of a subtask, the status button, the title link, labels, fields and
 * the conversations' state. A press anywhere on the card but its status button opens the task through its link; the
 * visible parts are decorative, the link's name says them (MC-9).
 */
function BoardCard({
  task,
  status,
  saving,
  dragged,
  today,
  onMove,
}: {
  task: TrackerTaskSummary;
  /** The status on screen: a moved card's pending one. */
  status: TrackerTaskStatus;
  saving: boolean;
  /** The card is being dragged: it fades to 50 % (tracker-board.md, «Тащат карточку»). */
  dragged: boolean;
  today: string;
  onMove: (status: TrackerTaskStatus) => void;
}) {
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const closed = status === 'done' || status === 'cancelled';
  const overdue = isOverdue({ dueDate: task.dueDate, status }, today);
  const due = task.dueDate === null ? null : formatDay(format, task.dueDate);
  const hasFields =
    task.priority !== 'none' ||
    task.dueDate !== null ||
    task.subtaskCounts.total > 0;

  const onClick = (event: MouseEvent<HTMLLIElement>): void => {
    // The menu is a portal: its clicks reach the card through React, not through the card's own elements.
    if (!(event.target instanceof Element)) return;
    if (!event.currentTarget.contains(event.target)) return;
    if (event.target.closest('a, button') !== null) return;
    linkRef.current?.click();
  };

  return (
    <li
      {...{ [BOARD_CARD_ATTRIBUTE]: task.id }}
      onClick={onClick}
      className={cn(
        'flex cursor-pointer flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2 hover:bg-state-hover has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-ring',
        dragged && 'opacity-50',
      )}
    >
      {task.parent !== null && (
        <TaskParentPrefix title={task.parent.title} className="text-caption" />
      )}
      <div className="flex items-start gap-1.5">
        <span
          data-task-id={task.id}
          data-card-part="status"
          className="-my-0.5 flex shrink-0"
        >
          <TrackerStatusSelect
            status={status}
            saving={saving}
            look="button"
            onSelect={onMove}
          />
        </span>
        <ShellLink
          ref={linkRef}
          href={trackerTaskPath(task.id)}
          data-task-id={task.id}
          data-card-part="link"
          className="min-w-0 text-ui outline-none"
        >
          <span className="sr-only">
            <TaskSummaryName
              task={task}
              status={status}
              due={due}
              overdue={overdue}
            />
          </span>
          <span
            aria-hidden
            className={cn(
              'line-clamp-3 break-words',
              closed ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {task.title}
          </span>
        </ShellLink>
      </div>
      {task.labels.length > 0 && (
        <div aria-hidden className="flex min-w-0">
          <TrackerLabelsText labels={task.labels} />
        </div>
      )}
      {hasFields && (
        <div aria-hidden className="flex items-center gap-2">
          <TrackerPriorityIcon priority={task.priority} />
          {task.dueDate !== null && (
            <TrackerDueIcon dueDate={task.dueDate} overdue={overdue} />
          )}
          <TrackerSubtaskCount counts={task.subtaskCounts} />
        </div>
      )}
      {task.state !== null && (
        <div aria-hidden className="flex min-w-0">
          <ConversationStateLabel
            state={task.state}
            label={tThread(`state.${task.state}`)}
          />
        </div>
      )}
    </li>
  );
}

const SKELETON_CARD_HEIGHTS = ['h-16', 'h-24', 'h-12'];

/** tracker-board.md «Loading»: six columns, each a heading skeleton and three card skeletons of different heights. */
export function BoardSkeleton() {
  return (
    <div aria-busy className={COLUMNS}>
      {Array.from({ length: 6 }, (_, column) => (
        <div key={column} className={COLUMN}>
          <Skeleton aria-hidden className="mb-2 h-5 w-28" />
          <div className="flex flex-col gap-2">
            {SKELETON_CARD_HEIGHTS.map((height) => (
              <Skeleton
                key={height}
                aria-hidden
                className={cn('rounded-lg', height)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

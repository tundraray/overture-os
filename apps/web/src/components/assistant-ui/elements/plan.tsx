/*
 * The compact plan of Tool UI (`plan`, `Plan.Compact`, https://github.com/assistant-ui/tool-ui, commit 49a8702 of
 * 2026-08-31), adapted to run-task-list.md, variant «План». Only the compact view is kept, without its outer card; the
 * collapsibles are Base UI's, the status icons are the web's task glyphs, each row says its status to a screen reader,
 * a new task shows without an entrance animation, and the one text comes from the catalogue.
 *
 * MIT License
 *
 * Copyright (c) 2025 AgentbaseAI Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
'use client';

import { cn } from '@overture-os/ui';
import type { ReactNode } from 'react';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { SessionTaskStatus } from '@overture-os/contracts';
import { TaskStatusGlyph } from '@/components/agent-status';
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from '@/components/collapsible-root';
import { ShimmerLabel } from '@/components/surfaces';

/** How many tasks show before the rest fold under «N more», as in the original. */
const INITIAL_VISIBLE_TODO_COUNT = 4;

export type PlanTodo = {
  id: string;
  label: string;
  status: SessionTaskStatus;
  description?: string;
};

export type PlanCompactProps = {
  /** At least one task: the plan has no empty state of its own. */
  todos: readonly PlanTodo[];
  maxVisibleTodos?: number;
  className?: string;
};

/** The task's label: muted once done, shimmering while in work; the status is read out after it (run-task-list.md, part 1). */
function TodoLabel({ todo }: { todo: PlanTodo }) {
  const tStatus = useTranslations('agents.taskStatus');
  return (
    <span className="min-w-0 flex-1 truncate text-ui leading-7">
      <ShimmerLabel
        active={todo.status === 'in_progress'}
        className={
          todo.status === 'completed'
            ? 'text-muted-foreground'
            : 'text-foreground'
        }
      >
        {todo.label}
      </ShimmerLabel>
      <span className="sr-only">, {tStatus(todo.status)}</span>
    </span>
  );
}

/** The 1 px line under a task's icon down to the next task's icon (run-task-list.md, part 2). */
function Connector() {
  return (
    <div
      aria-hidden
      className="bg-border absolute top-[1.375rem] left-[calc(0.75rem-0.5px)] h-[calc(100%-1rem)] w-px"
    />
  );
}

function TodoIcon({ status }: { status: SessionTaskStatus }) {
  return (
    <span className="relative z-10 flex h-7 w-4 shrink-0 items-center justify-center">
      <TaskStatusGlyph status={status} />
    </span>
  );
}

function PlanTodoItem({
  todo,
  showConnector,
}: {
  todo: PlanTodo;
  showConnector: boolean;
}) {
  if (!todo.description) {
    return (
      <li className="relative flex min-w-0 items-start gap-2 px-1 touch:min-h-10">
        {showConnector && <Connector />}
        <TodoIcon status={todo.status} />
        <TodoLabel todo={todo} />
      </li>
    );
  }

  return (
    <li className="relative min-w-0">
      {showConnector && <Connector />}
      <CollapsibleRoot className="min-w-0">
        <CollapsibleTrigger className="group/todo focus-inset flex w-full min-w-0 items-start gap-2 rounded-md px-1 text-left hover:bg-state-hover touch:min-h-10">
          <TodoIcon status={todo.status} />
          <TodoLabel todo={todo} />
          <span className="flex h-7 w-5 shrink-0 items-center justify-center">
            <ChevronRight
              aria-hidden
              className="text-subtle-foreground size-3 transition-transform duration-(--duration-fast) group-data-panel-open/todo:rotate-90 motion-reduce:transition-none"
            />
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <p className="text-foreground min-w-0 pe-1 pb-2 ps-7 text-body wrap-break-word whitespace-pre-wrap">
            {todo.description}
          </p>
        </CollapsibleContent>
      </CollapsibleRoot>
    </li>
  );
}

function TodoList({ todos }: { todos: readonly PlanTodo[] }) {
  return (
    <>
      {todos.map((todo, index) => (
        <PlanTodoItem
          key={todo.id}
          todo={todo}
          showConnector={index < todos.length - 1}
        />
      ))}
    </>
  );
}

/** The last row of a list: «N more», which opens the rest of the list's rows in place under itself. */
export function MoreRows({
  count,
  children,
}: {
  count: number;
  /** The rows under «N more», each an `li`. */
  children: ReactNode;
}) {
  const t = useTranslations('agents.tasks');
  return (
    <li className="min-w-0">
      <CollapsibleRoot>
        <CollapsibleTrigger className="focus-inset text-muted-foreground hover:text-foreground flex min-h-7 items-center gap-2 rounded-md px-1 text-ui touch:min-h-10">
          <MoreHorizontal aria-hidden className="size-4 shrink-0" />
          <span>{t('more', { count })}</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="flex min-w-0 flex-col">{children}</ul>
        </CollapsibleContent>
      </CollapsibleRoot>
    </li>
  );
}

/**
 * The plan's tasks in order: the first `maxVisibleTodos` show, the rest open in place under «N more»; a task with a
 * description opens it in place.
 */
export function PlanCompact({
  todos,
  maxVisibleTodos = INITIAL_VISIBLE_TODO_COUNT,
  className,
}: PlanCompactProps) {
  const t = useTranslations('agents.tasks');
  const visibleTodos = todos.slice(0, maxVisibleTodos);
  const hiddenTodos = todos.slice(maxVisibleTodos);

  return (
    <ul
      aria-label={t('listLabel')}
      data-slot="plan"
      className={cn('flex min-w-0 flex-col', className)}
    >
      <TodoList todos={visibleTodos} />
      {hiddenTodos.length > 0 && (
        <MoreRows count={hiddenTodos.length}>
          <TodoList todos={hiddenTodos} />
        </MoreRows>
      )}
    </ul>
  );
}

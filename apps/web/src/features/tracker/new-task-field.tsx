'use client';

import {
  useId,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { LoaderCircle, PlusIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { THREAD_TITLE_MAX_LENGTH } from '@overture-os/contracts';
import { CAPTION } from '@/components/admin-form';
import { Input } from '@/components/ui/input';
import { useShellServices } from '@/features/shell/shell-actions';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { startTimer } from '@/lib/timer';
import { cn } from '@/lib/utils';
import { trackerApi } from './tracker-api';
import { describeTrackerError } from './tracker-errors';

/**
 * TT-04 "New task", and with a parent TX-08 "New subtask" (tracker-extras KD-7): Enter creates a task with the
 * typed title; an empty field creates nothing, Esc clears it. While the request runs the field is read-only, not
 * disabled, so focus stays in it; a refusal keeps the text and shows the reason under the field.
 */
export function NewTaskField({
  parentId,
  inputRef,
  onCreated,
}: {
  /** The task the new one is a subtask of; the field then speaks of subtasks. */
  parentId?: string;
  /** The screen focuses the field when the label filter goes (TX-03). */
  inputRef?: Ref<HTMLInputElement>;
  onCreated: () => void;
}) {
  const t = useTranslations('tracker');
  const tErrors = useTranslations('errors');
  const { announcer } = useShellServices();
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const errorId = useId();
  const subtask = parentId !== undefined;
  const label = t(subtask ? 'subtasks.newSubtask' : 'list.newTask');

  async function create(): Promise<void> {
    const trimmed = title.trim();
    if (creating || trimmed === '') return;
    setCreating(true);
    setError(null);
    const durationMs = startTimer();
    try {
      const task = await trackerApi.create({
        title: trimmed,
        description: '',
        ...(subtask ? { parentId } : {}),
      });
      logger.info('tracker: task created', {
        taskId: task.id,
        parentId: parentId ?? null,
        durationMs: durationMs(),
      });
      setTitle('');
      announcer
        .getState()
        .announce(
          subtask ? 'tracker.subtasks.created' : 'tracker.list.created',
          {
            title: task.title,
          },
        );
      onCreated();
    } catch (cause) {
      logger.warn('tracker: create refused', {
        parentId: parentId ?? null,
        durationMs: durationMs(),
        ...describeApiError(cause),
      });
      setError(
        describeTrackerError(tErrors, cause, {
          where: subtask ? 'create_subtask' : 'create',
        }).text,
      );
    } finally {
      setCreating(false);
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setTitle('');
      setError(null);
      return;
    }
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void create();
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="relative flex items-center">
        <PlusIcon
          aria-hidden
          className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground"
        />
        <Input
          ref={inputRef}
          aria-label={label}
          placeholder={label}
          maxLength={THREAD_TITLE_MAX_LENGTH}
          value={title}
          readOnly={creating}
          aria-busy={creating || undefined}
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={onKeyDown}
          className="pr-9 pl-8"
        />
        {creating && (
          <LoaderCircle
            aria-hidden
            className="absolute right-2.5 size-4 animate-spin text-muted-foreground"
          />
        )}
      </div>
      {error !== null && (
        <p id={errorId} className={cn(CAPTION, 'text-destructive')}>
          {error}
        </p>
      )}
    </div>
  );
}

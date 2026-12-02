import type { Language } from '@overture-os/contracts';
import type {
  TrackerTaskEventRow,
  TrackerTaskLinkListRow,
} from '@overture-os/db';

/** How many of the task's last comments its text carries, the delegation's note included. */
const TASK_TEXT_COMMENTS = 3;

/** A comment of the task's text: the employee's, or an agent's under its name (`null` — the chat agent). */
export interface TaskTextComment {
  readonly author: 'employee' | { readonly agentName: string | null };
  readonly text: string;
}

export interface TaskTextInput {
  readonly language: Language;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  /** The last comments of the feed, oldest first. */
  readonly comments: readonly TaskTextComment[];
}

const TEXTS = {
  en: {
    task: 'Task from the tracker',
    title: 'Title',
    description: 'Description',
    status: 'Status',
    comments: 'Last comments',
    you: 'you',
    chat: 'chat',
  },
  ru: {
    task: 'Задача из трекера',
    title: 'Название',
    description: 'Описание',
    status: 'Статус',
    comments: 'Последние комментарии',
    you: 'вы',
    chat: 'чат',
  },
} as const;

/**
 * The last comments of the feed, oldest first, each with its author: an agent's under the name its conversation's
 * link keeps; a delegation's `note` goes last.
 */
export function lastTaskComments(
  events: readonly TrackerTaskEventRow[],
  links: readonly TrackerTaskLinkListRow[],
  note?: string,
): TaskTextComment[] {
  const nameOf = new Map(
    links.map(({ link }) => [link.conversationId, link.agentName]),
  );
  const comments = events.flatMap((row): TaskTextComment[] => {
    if (row.kind !== 'comment' || row.text === null) return [];
    if (row.author === 'employee')
      return [{ author: 'employee', text: row.text }];
    const agentName =
      row.conversationId === null
        ? null
        : (nameOf.get(row.conversationId) ?? null);
    return [{ author: { agentName }, text: row.text }];
  });
  if (note !== undefined) comments.push({ author: 'employee', text: note });
  return comments.slice(-TASK_TEXT_COMMENTS);
}

/**
 * The text of a tracker task (composer-context design-server.md, KD-2): the title, the description, the status and
 * the last comments with their authors. The tracker's start message and a task mention's snapshot are built on it.
 */
export function taskText(input: TaskTextInput): string {
  const text = TEXTS[input.language];
  const lines = [
    text.task,
    `${text.title}: ${input.title}`,
    ...(input.description === ''
      ? []
      : [`${text.description}:`, input.description]),
    `${text.status}: ${input.status}`,
  ];
  if (input.comments.length > 0)
    lines.push(
      '',
      `${text.comments}:`,
      ...input.comments.map(({ author, text: comment }) => {
        const name =
          author === 'employee' ? text.you : (author.agentName ?? text.chat);
        return `- ${name}: ${comment}`;
      }),
    );
  return lines.join('\n');
}

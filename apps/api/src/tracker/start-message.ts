import { type Language, TRACKER_REPORT_TOOL } from '@overture-os/contracts';
import { taskText, type TaskTextInput } from '../chat/task-text';

export interface StartMessageInput extends TaskTextInput {
  /** An agent of the «+» menu was chosen: its chip goes with the message. */
  readonly withAgent: boolean;
}

const TEXTS: Record<
  Language,
  {
    readonly work: (withAgent: boolean) => string;
    readonly rules: readonly string[];
  }
> = {
  en: {
    work: (withAgent) =>
      withAgent
        ? 'Start the agent of the chip on this task and carry its result over to the task.'
        : 'Work on this task yourself.',
    rules: [
      `Report on the task with ${TRACKER_REPORT_TOOL}: a comment on how the work goes;`,
      'status in_review when the work is done, needs_decision when the employee must decide something.',
      'The task changes only through these calls.',
    ],
  },
  ru: {
    work: (withAgent) =>
      withAgent
        ? 'Запусти над задачей агента из чипа и перенеси его итог на задачу.'
        : 'Поработай над задачей сам.',
    rules: [
      `Отчитывайся на задаче вызовом ${TRACKER_REPORT_TOOL}: комментарий о ходе работы;`,
      'статус in_review, когда работа готова, needs_decision, когда нужно решение сотрудника.',
      'Задача меняется только этими вызовами.',
    ],
  },
};

/**
 * The first message of a task's conversation (task-tracker design-server.md): the task's text of the chat, then what
 * to do with the chosen agent and the rules of the report. The chip itself goes with the send as a typed message's does.
 */
export function startMessage(input: StartMessageInput): string {
  const text = TEXTS[input.language];
  return [taskText(input), '', text.work(input.withAgent), ...text.rules].join(
    '\n',
  );
}

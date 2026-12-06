import { taskText, type TaskTextInput } from '../chat/task-text';
import { TEXTS } from '../i18n/texts';

export interface StartMessageInput extends TaskTextInput {
  /** An agent of the «+» menu was chosen: its chip goes with the message. */
  readonly withAgent: boolean;
}

/**
 * The first message of a task's conversation (task-tracker design-server.md): the task's text of the chat, then what
 * to do with the chosen agent and the rules of the report. The chip itself goes with the send as a typed message's does.
 */
export function startMessage(input: StartMessageInput): string {
  const text = TEXTS[input.language].taskStart;
  return [
    taskText(input),
    '',
    input.withAgent ? text.workWithAgent : text.workAlone,
    ...text.rules,
  ].join('\n');
}

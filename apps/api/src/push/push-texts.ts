import type { AttentionEvent, Language } from '@overture-os/contracts';

interface PushTexts {
  /** The test notification. */
  readonly test: { readonly title: string; readonly body: string };
  /** The title of a conversation without a title. */
  readonly untitled: string;
  /** The body of an attention push: one event, nothing of the reply. */
  readonly event: Readonly<Record<AttentionEvent, string>>;
}

/**
 * The texts of a push in the subscription's language (attention-push KD-6). They repeat the web's texts: the test
 * notification of attention-push `uxrd.md` MC-7, the events of live-feed `uxrd.md` MC-10 and the web's
 * `shell.thread.untitled` — a change there changes these too.
 */
export const PUSH_TEXTS: Record<Language, PushTexts> = {
  en: {
    test: {
      title: 'Overture OS',
      body: 'Test notification: everything works on this device.',
    },
    untitled: 'New chat',
    event: {
      decision: 'Waiting for your decision',
      answer: 'Reply ready',
      failure: 'Failed: the agent stopped with an error',
    },
  },
  ru: {
    test: {
      title: 'Overture OS',
      body: 'Тестовое уведомление: на этом устройстве всё работает.',
    },
    untitled: 'Новая беседа',
    event: {
      decision: 'Ждёт вашего решения',
      answer: 'Ответ готов',
      failure: 'Сбой: агент остановился с ошибкой',
    },
  },
};

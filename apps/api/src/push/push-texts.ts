import type { Language } from '@overture-os/contracts';

/**
 * The texts of a push in the subscription's language (attention-push KD-6). They repeat the web's texts: the test
 * notification of attention-push `uxrd.md` MC-7.
 */
export const PUSH_TEXTS: Record<
  Language,
  { readonly test: { readonly title: string; readonly body: string } }
> = {
  en: {
    test: {
      title: 'Overture OS',
      body: 'Test notification: everything works on this device.',
    },
  },
  ru: {
    test: {
      title: 'Overture OS',
      body: 'Тестовое уведомление: на этом устройстве всё работает.',
    },
  },
};

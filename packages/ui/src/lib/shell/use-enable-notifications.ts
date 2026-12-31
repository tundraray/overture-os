'use client';

import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { useLogger } from '../../app-platform';

import { useShellServices } from './shell-services';

/**
 * "Turn on notifications" of the offer, the notifications section and "Turn on in browser" of a row's menu: asks the
 * browser (only ever from the user's click); a refusal shows a notice. Resolves once the browser has answered.
 */
export function useEnableNotifications(): () => Promise<void> {
  const logger = useLogger();
  const t = useTranslations('shell.notifications');
  const { notifications } = useShellServices();

  return async () => {
    try {
      const answer = await notifications.ask();
      if (answer === 'denied') toast(t('denied'));
    } catch (error) {
      logger.error('notifications: permission request failed', { error });
    }
  };
}

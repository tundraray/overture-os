'use client';

import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { useLogger } from '../../app-platform';

import { useShellServices } from './shell-services';

/**
 * "Turn on notifications" of the offer LF-03, the section LF-04 and "Turn on in browser" of LF-05: asks the browser
 * (only ever from the user's click, UXRD KD-3); a refusal shows MC-3. Resolves once the browser has answered.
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

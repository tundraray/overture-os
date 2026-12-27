import { ChatWelcome } from '@overture-os/ui';
import { useTranslations } from 'next-intl';

export function ShellWelcome() {
  const t = useTranslations('shell.welcome');
  return <ChatWelcome as="p" title={t('title')} hint={t('hint')} />;
}

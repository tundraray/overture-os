'use client';

import { RotateCwIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import { Button } from './button';

/** A page's list that could not be read, or its next page: `text` and "Try again" in the middle of the area. */
export function ReadError({
  text,
  onRetry,
}: {
  text: string;
  onRetry: () => void;
}) {
  const t = useTranslations('shell.panel');
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center text-ui">
      <p role="alert">{text}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RotateCwIcon aria-hidden />
        {t('retry')}
      </Button>
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';

import { Button } from './button';

/** The skeleton waits this long, so a quick read does not flash. */
const SKELETON_DELAY_MS = 150;

/** True once the skeleton is due: its wait since the component mounted is over. */
export function useSkeletonDelay(): boolean {
  const [late, setLate] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SKELETON_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  return late;
}

/** A tab's read failed: `text` and "Try again", which reads it again. */
export function TabError({
  text,
  onRetry,
}: {
  text: string;
  onRetry: () => void;
}) {
  const t = useTranslations('shell.panel');
  return (
    <div
      role="status"
      className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center"
    >
      <p className="text-foreground text-ui">{text}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}

/** A document or a record in a panel could not be read: `text` and "Try again" at the top of its place. */
export function PanelReadError({
  text,
  onRetry,
}: {
  text: string;
  onRetry: () => void;
}) {
  const t = useTranslations('shell.panel');
  return (
    <div className="flex flex-col items-center gap-3 py-6 text-center">
      <p className="text-foreground text-ui">{text}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}

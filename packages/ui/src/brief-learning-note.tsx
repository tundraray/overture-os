'use client';
import { InfoIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

export function BriefLearningNote() {
  const t = useTranslations('agents');
  return (
    <p className="text-foreground flex items-start gap-1.5 text-caption font-medium">
      <InfoIcon aria-hidden className="text-info mt-px size-3.5 shrink-0" />
      {t('decision.selfLearning')}
    </p>
  );
}

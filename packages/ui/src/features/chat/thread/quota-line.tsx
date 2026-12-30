'use client';

import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import { CircleXIcon, TriangleAlertIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import type { MyModels } from '@overture-os/contracts';

import type { SeedTarget } from '@overture-os/client';
import { Button } from '../../../button';
import { formatDay, formatQuota } from '../../../formats';
import { useFeedSelector } from '../feed/feed-context';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useIsUnstarted } from './use-is-unstarted';
import { quotaResetDay, quotaWarningOf } from '../../../access-texts';
import { useResource } from '../../../use-resource';
import { useReadErrors } from '../../../read-errors';

/**
 * EL-05: the quota of the model chosen in the field — `chat.model` of a started conversation, the new one's choice or
 * start model — once a tenth of it or less is left, or it is used up (MC-3). "My models" are read when the line
 * appears, when the field's model changes and when the conversation's turn ends (KD-3, AC-08.5); a failed
 * read shows no line until the next. The line is announced politely when it appears and when it turns to used up.
 */
export const QuotaLine: FC<{
  target: SeedTarget;
  onChooseModel: () => void;
}> = ({ target, onChooseModel }) => {
  const t = useTranslations('chat.composer.quota');
  const format = useFormatter();
  const { feedModels, composerSeed, announcer } = useShellServices();
  const fresh = useIsUnstarted(target);
  const chat = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.chat : null),
    null,
  );
  const seeded = useStore(composerSeed, (state) =>
    fresh ? (state.choices.get(target)?.model ?? null) : null,
  );
  const chatModel = fresh ? null : (chat?.model ?? null);
  const working = chat?.status === 'working';
  // Counts the turns that ended while the line is shown: each end reads the spend again, a start does not (KD-3).
  const [turnEnds, setTurnEnds] = useState({ working, count: 0 });
  if (turnEnds.working !== working)
    setTurnEnds({
      working,
      count: working ? turnEnds.count : turnEnds.count + 1,
    });
  const read = useResource(
    feedModels,
    `${chatModel ?? seeded ?? ''}:${turnEnds.count}`,
    'composer: quota line',
    useReadErrors(),
  );
  // The amounts on screen stay while the next read runs; a failed read shows no line until the next.
  const [models, setModels] = useState<MyModels | null>(null);
  if (read.status === 'ready' && read.data !== models)
    setModels(read.data ?? null);
  if (read.status === 'error' && models !== null) setModels(null);

  const model = fresh ? (seeded ?? models?.startModel ?? null) : chatModel;
  const row = models?.models.find((each) => each.model === model);
  const warning = row === undefined ? null : quotaWarningOf(row);
  const date = formatDay(format, quotaResetDay(new Date()));
  const values = useMemo(
    () =>
      row === undefined || warning === null || row.quotaUsd === null
        ? null
        : {
            model: row.name,
            remaining: format.number(row.remainingUsd ?? 0, 'usd'),
            quota: formatQuota(format, row.quotaUsd),
            date,
          },
    [row, warning, format, date],
  );
  const key = warning === 'usedUp' ? 'usedUp' : 'left';
  const text = values === null ? null : t(key, values);

  // Announced once per view, not again when only the amounts change after a turn.
  const announced = useRef<typeof warning>(null);
  useEffect(() => {
    if (warning === announced.current) return;
    announced.current = warning;
    if (values !== null)
      announcer.getState().announce(`chat.composer.quota.${key}`, values);
  }, [announcer, warning, key, values]);

  if (text === null) return null;
  return (
    <p className="text-muted-foreground mt-1 flex items-start gap-1.5 px-2.5 text-caption">
      {warning === 'usedUp' ? (
        <CircleXIcon
          aria-hidden
          className="text-destructive mt-0.5 size-3.5 shrink-0"
        />
      ) : (
        <TriangleAlertIcon
          aria-hidden
          className="text-warning mt-0.5 size-3.5 shrink-0"
        />
      )}
      <span>
        {text}
        {warning === 'usedUp' && (
          <>
            {' '}
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-caption"
              onClick={onChooseModel}
            >
              {t('chooseModel')}
            </Button>
          </>
        )}
      </span>
    </p>
  );
};

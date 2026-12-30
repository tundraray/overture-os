'use client';

import { useId, useState, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'use-intl';
import { libraryApi, describeApiError } from '@overture-os/client';
import {
  LanguageSchema,
  TRAINING_GOAL_MAX,
  threadPath,
} from '@overture-os/contracts';
import { Button } from '../../button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../dialog';
import { cn } from '../../utils';
import { TrainingStatusLabel } from '../../agent-status';
import { useAppPlatform, useLogger } from '../../app-platform';
import { AdminTextField } from '../../admin-form';
import { CAPTION } from '../../documents/form-parts';
import { FormError } from '../../form-feedback';
import { formatListTime } from '../../formats';
import { useShellServices } from '../../lib/shell/shell-services';
import { ShellLink } from '../../shell-link';
import { describeLibraryError } from '../library/library-errors';
import type { TrainingBlockProps } from '../../lib/shell/shell-slots';
import { useFollowUp } from '../../lib/shell/use-follow-up';
import { useReloadOnReconnect } from '../../lib/shell/use-reload-on-reconnect';
import { useResource } from '../../use-resource';
import { useReadErrors } from '../../read-errors';

/** Three lines of the goal at first, growing with its text up to eight. */
const GOAL_HEIGHT = 'min-h-[calc(3lh+1rem)] max-h-[calc(8lh+1rem)]';

const LINK =
  'text-primary w-fit text-ui font-medium underline-offset-4 hover:underline touch:min-h-10';

/**
 * «Train» and its start window: an optional goal, the spend line and «Start training». The goal goes trimmed and
 * a blank one not at all; a started training opens its conversation. A refusal stays in the window as a form error
 * with the goal kept, and `onRefused` rereads the state.
 */
function StartTrainingDialog({
  id,
  name,
  spendLine,
  onRefused,
}: {
  id: string;
  name: string;
  spendLine: string;
  onRefused: () => void;
}) {
  const logger = useLogger();
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const tCommon = useTranslations('common');
  const locale = LanguageSchema.parse(useLocale());
  const { navigate } = useAppPlatform();
  const followUp = useFollowUp();
  const goalId = useId();
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<ReactNode>(null);

  const show = (next: boolean): void => {
    if (starting) return;
    if (next) {
      setGoal('');
      setError(null);
    }
    setOpen(next);
  };

  async function start(): Promise<void> {
    if (starting) return;
    setStarting(true);
    setError(null);
    const trimmed = goal.trim();
    try {
      const started = await libraryApi.startTraining(id, {
        language: locale,
        ...(trimmed !== '' && { goal: trimmed }),
      });
      setOpen(false);
      followUp(() => navigate(threadPath(started.trainingId)));
    } catch (cause) {
      logger.warn('library: training start refused', {
        recordId: id,
        failure: describeApiError(cause),
      });
      setError(describeLibraryError(tErrors, cause, { where: 'train' }).text);
      onRefused();
    } finally {
      setStarting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={show}>
      <Button variant="outline" size="sm" onClick={() => show(true)}>
        {t('training.train')}
      </Button>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>{t('training.startTitle', { name })}</DialogTitle>
        </DialogHeader>
        <fieldset disabled={starting} className="contents">
          <AdminTextField
            id={goalId}
            label={t('training.goal')}
            hint={t('training.goalHint')}
            placeholder={t('training.goalPlaceholder')}
            multiline
            inputClassName={GOAL_HEIGHT}
            maxLength={TRAINING_GOAL_MAX}
            value={goal}
            error={undefined}
            onChange={setGoal}
          />
        </fieldset>
        <p className={cn(CAPTION, 'text-muted-foreground')}>{spendLine}</p>
        {error !== null && <FormError>{error}</FormError>}
        <DialogFooter>
          <DialogClose
            render={<Button type="button" variant="outline" size="sm" />}
            disabled={starting}
          >
            {tCommon('cancel')}
          </DialogClose>
          <Button
            type="button"
            size="sm"
            aria-busy={starting || undefined}
            onClick={() => void start()}
          >
            {starting && <LoaderCircle aria-hidden className="animate-spin" />}
            {t('training.start')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * UXRD SL-01 parts 2–4, "Training": the training state is read on open (KD-1), and nothing shows without
 * `canTrain` or after a failed read (logged by `useResource`). `selfLearning` is the host's switch; `null` — a
 * host without one: the flag comes from the state, with its MC-1 line.
 */
export function TrainingBlock({ id, name, selfLearning }: TrainingBlockProps) {
  const t = useTranslations('library');
  const format = useFormatter();
  const state = useResource(
    () => libraryApi.trainingState(id),
    `training-state:${id}`,
    'library',
    useReadErrors(),
  );
  useReloadOnReconnect(state);
  const { panel } = useShellServices();
  // The training's conversation opens with its tab «Training» (feed-widgets KD-2): put in that conversation before going there.
  const showRun = (threadId: string) => (): void =>
    panel.open(threadId, { kind: 'run' });

  if (state.data === undefined || !state.data.canTrain) return null;
  const { running, lastFinished, capUsd, attemptLimit } = state.data;
  const on = selfLearning ?? state.data.selfLearning;
  const usd = (value: number) => format.number(value, 'usd');

  return (
    <div className="flex flex-col gap-1.5">
      {selfLearning === null && (
        <p className="text-foreground text-ui">
          {t(on ? 'selfLearning.on' : 'selfLearning.off')}
        </p>
      )}
      {on && (
        <>
          {running === null ? (
            <div className="flex flex-wrap items-center gap-2">
              <StartTrainingDialog
                id={id}
                name={name}
                spendLine={t('training.startSpend', {
                  cap: usd(capUsd),
                  attempts: attemptLimit,
                })}
                onRefused={state.reload}
              />
              <span className={cn(CAPTION, 'text-muted-foreground')}>
                {t('training.willSpend', { cap: usd(capUsd) })}
              </span>
            </div>
          ) : (
            <>
              <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-caption">
                <TrainingStatusLabel
                  status="running"
                  capped={false}
                  reason={null}
                />
                {`· ${t('training.spent', { spent: usd(running.spentUsd), cap: usd(running.capUsd) })}`}
              </p>
              {running.startedByMe && (
                <ShellLink
                  href={threadPath(running.id)}
                  onNavigate={showRun(running.id)}
                  className={LINK}
                >
                  {t('training.openConversation')}
                </ShellLink>
              )}
            </>
          )}
          {lastFinished !== null && (
            <>
              <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-caption">
                {t('training.last', {
                  at: formatListTime(format, lastFinished.finishedAt),
                })}
                <TrainingStatusLabel
                  status={lastFinished.status}
                  capped={false}
                  reason={null}
                />
                {lastFinished.status === 'done' &&
                  t(
                    lastFinished.recommended
                      ? 'training.lastRecommended'
                      : 'training.lastNotRecommended',
                  )}
              </p>
              <ShellLink
                href={threadPath(lastFinished.id)}
                onNavigate={showRun(lastFinished.id)}
                className={LINK}
              >
                {t('training.openResult')}
              </ShellLink>
            </>
          )}
        </>
      )}
    </div>
  );
}

'use client';

import { settingsHeading } from '@/lib/focus';
import { useId, useState, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useResource } from '@/hooks/use-resource';
import { adminApi } from '@/features/admin/admin-api';
import {
  parseDecimal,
  selfLearningSettingsRules,
  type SelfLearningSettingsValues,
} from '@/lib/form-rules';
import {
  AdminForm,
  AdminTextField,
  CAPTION,
  FormError,
  describeRefusal,
} from '@/components/admin-form';
import { DataTable, resourceTableState } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from 'cn';

/** Called after `selfLearningSettingsRules` passed, so both texts read as numbers. */
async function save({
  memoryIndexTokens,
  trainingCapUsd,
  nightlyReview,
}: SelfLearningSettingsValues): Promise<void> {
  const tokens = parseDecimal(memoryIndexTokens);
  const cap = parseDecimal(trainingCapUsd);
  if (tokens === null || cap === null)
    throw new Error('Self-learning settings: a value was sent unchecked');
  await adminApi.selfLearning.saveSettings({
    memoryIndexTokens: tokens,
    trainingCapUsd: cap,
    nightlyReview,
  });
}

/**
 * daily-learning FR-06, FR-08: when the last review started and «Run now». The button is busy while the request
 * runs, so a second press sends nothing; the start the route answers is shown without a new read.
 */
function NightlyReviewRun({ lastStartedAt }: { lastStartedAt: string | null }) {
  const t = useTranslations('admin.library.selfLearning');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const [startedAt, setStartedAt] = useState(lastStartedAt);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<ReactNode>(null);

  async function run(): Promise<void> {
    setError(null);
    setRunning(true);
    try {
      setStartedAt((await adminApi.selfLearning.runReview()).startedAt);
    } catch (cause) {
      const refusal = describeRefusal(tErrors, cause, {
        logEvent: 'admin: nightly review',
      });
      if (refusal !== null) setError(refusal.text);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm leading-5 text-foreground">
        {startedAt === null
          ? t('noReview')
          : t('lastReview', {
              at: format.dateTime(new Date(startedAt), 'dayTime'),
            })}
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={running}
        onClick={() => void run()}
      >
        {running && <LoaderCircle className="animate-spin" aria-hidden />}
        {running ? t('runNowStarting') : t('runNow')}
      </Button>
      {error !== null && <FormError>{error}</FormError>}
    </div>
  );
}

/**
 * AS-01 under the system settings: the size of the memory index in every step of a run, the spend cap of one
 * training and the nightly run review (daily-learning FR-01), saved by one send.
 */
export function SelfLearningSettingsForm() {
  const t = useTranslations('admin.library.selfLearning');
  const headingId = useId();
  const reviewHintId = useId();
  const settings = useResource(
    adminApi.selfLearning.settings,
    'self-learning:settings',
  );
  const data = settings.data;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2
        id={headingId}
        {...settingsHeading('self-learning')}
        className="text-base leading-6 font-semibold outline-none"
      >
        {t('title')}
      </h2>
      {data === undefined ? (
        <DataTable
          caption={t('title')}
          columns={[]}
          state={resourceTableState(settings, t('loadFailed'))}
        />
      ) : (
        // Every save moves `updatedAt`: the new read starts the form from the values the server now holds.
        <AdminForm<SelfLearningSettingsValues>
          key={data.updatedAt ?? 'defaults'}
          variant="page"
          initialValues={{
            memoryIndexTokens: String(data.memoryIndexTokens),
            trainingCapUsd: String(data.trainingCapUsd),
            nightlyReview: data.nightlyReview,
          }}
          validate={selfLearningSettingsRules}
          hasChange={(values) =>
            values.memoryIndexTokens !== String(data.memoryIndexTokens) ||
            values.trainingCapUsd !== String(data.trainingCapUsd) ||
            values.nightlyReview !== data.nightlyReview
          }
          onSubmit={save}
          submitLabel={t('save')}
          savedText={t('saved')}
          onSaved={settings.reload}
          logEvent="admin: self-learning settings"
        >
          {(form) => (
            <>
              <AdminTextField
                {...form.field('memoryIndexTokens')}
                label={t('memoryIndexTokens')}
                hint={t('memoryIndexTokensHint')}
                inputMode="numeric"
                inputClassName="w-24"
                value={form.values.memoryIndexTokens}
                onChange={(value) => form.set('memoryIndexTokens', value)}
              />
              <AdminTextField
                {...form.field('trainingCapUsd')}
                label={t('trainingCapUsd')}
                hint={t('trainingCapUsdHint')}
                inputMode="decimal"
                inputClassName="w-24"
                value={form.values.trainingCapUsd}
                onChange={(value) => form.set('trainingCapUsd', value)}
              />
              <div className="flex flex-col gap-0.5">
                <Label className="flex w-fit items-center gap-2 text-sm leading-5 font-medium text-foreground touch:min-h-10">
                  <Switch
                    checked={form.values.nightlyReview}
                    aria-describedby={reviewHintId}
                    onCheckedChange={(next) => form.set('nightlyReview', next)}
                  />
                  {t('nightlyReview')}
                </Label>
                <p
                  id={reviewHintId}
                  className={cn(CAPTION, 'text-muted-foreground')}
                >
                  {t('nightlyReviewHint')}
                </p>
              </div>
              <NightlyReviewRun lastStartedAt={data.lastReviewStartedAt} />
            </>
          )}
        </AdminForm>
      )}
    </section>
  );
}

'use client';

import { settingsHeading } from '@/lib/focus';
import { Fragment, useId, useState, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useResource } from '@/hooks/use-resource';
import {
  VectorStoreKindSchema,
  type SelfLearningSettings,
  type VectorStoreBody,
  type VectorStoreView,
} from '@overture-os/contracts';
import { adminApi } from '@/features/admin/admin-api';
import {
  parseDecimal,
  selfLearningSettingsRules,
  type SelfLearningSettingsValues,
} from '@/lib/form-rules';
import {
  AdminForm,
  AdminRadioField,
  AdminTextField,
  CAPTION,
  FormError,
  describeRefusal,
  type AdminFormApi,
} from '@/components/admin-form';
import { SecretField, typedKey } from '@/components/secret-field';
import { DataTable, resourceTableState } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/** The number fields of the form, in the order they stand; each also names its label and hint. */
const NUMBER_FIELDS = [
  { name: 'memoryIndexTokens', inputMode: 'numeric' },
  { name: 'trainingCapUsd', inputMode: 'decimal' },
  { name: 'trainingAttempts', inputMode: 'numeric' },
  { name: 'trainingPastTasks', inputMode: 'numeric' },
  { name: 'qualityThreshold', inputMode: 'decimal' },
  { name: 'qualityDrop', inputMode: 'decimal' },
] as const satisfies readonly {
  name: keyof SelfLearningSettingsValues;
  inputMode: 'numeric' | 'decimal';
}[];

type NumberField = (typeof NUMBER_FIELDS)[number]['name'];

const valuesOf = (
  settings: SelfLearningSettings,
): SelfLearningSettingsValues => ({
  memoryIndexTokens: String(settings.memoryIndexTokens),
  trainingCapUsd: String(settings.trainingCapUsd),
  nightlyReview: settings.nightlyReview,
  trainingAttempts: String(settings.trainingAttempts),
  trainingPastTasks: String(settings.trainingPastTasks),
  qualityThreshold: String(settings.qualityThreshold),
  qualityDrop: String(settings.qualityDrop),
  vectorStore: settings.vectorStore.store,
  qdrantUrl: settings.vectorStore.qdrant?.url ?? '',
  qdrantApiKey: undefined,
});

/** Postgres carries only the choice; Qdrant carries its address, and the key only when one was typed. */
function vectorStoreBodyOf({
  vectorStore,
  qdrantUrl,
  qdrantApiKey,
}: SelfLearningSettingsValues): VectorStoreBody {
  if (vectorStore === 'postgres') return { store: vectorStore };
  return {
    store: vectorStore,
    qdrant: { url: qdrantUrl.trim(), ...typedKey(qdrantApiKey) },
  };
}

/** Whether the form holds another store or another Qdrant address than the saved one: its vectors start anew. */
function vectorStoreMoved(
  { vectorStore, qdrantUrl }: SelfLearningSettingsValues,
  saved: VectorStoreView,
): boolean {
  return (
    vectorStore !== saved.store ||
    (vectorStore === 'qdrant' && qdrantUrl.trim() !== (saved.qdrant?.url ?? ''))
  );
}

/** Called after `selfLearningSettingsRules` passed, so every text reads as a number. */
async function save(values: SelfLearningSettingsValues): Promise<void> {
  const numberOf = (field: NumberField): number => {
    const value = parseDecimal(values[field]);
    if (value === null)
      throw new Error(`Self-learning settings: ${field} was sent unchecked`);
    return value;
  };
  await adminApi.selfLearning.saveSettings({
    memoryIndexTokens: numberOf('memoryIndexTokens'),
    trainingCapUsd: numberOf('trainingCapUsd'),
    nightlyReview: values.nightlyReview,
    trainingAttempts: numberOf('trainingAttempts'),
    trainingPastTasks: numberOf('trainingPastTasks'),
    qualityThreshold: numberOf('qualityThreshold'),
    qualityDrop: numberOf('qualityDrop'),
    vectorStore: vectorStoreBodyOf(values),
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
      <p className="text-ui text-foreground">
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
 * Where the vectors of memory records are kept: Postgres or Qdrant, and for Qdrant its address and its key. The
 * saved key never comes back, only whether it is set and its last four characters.
 */
function VectorStoreFields({
  form,
  saved,
}: {
  form: AdminFormApi<SelfLearningSettingsValues>;
  saved: VectorStoreView;
}) {
  const t = useTranslations('admin.library.selfLearning');
  const { values } = form;
  return (
    <>
      <AdminRadioField
        label={t('vectorStore')}
        value={values.vectorStore}
        options={[
          {
            value: VectorStoreKindSchema.enum.postgres,
            label: t('vectorStorePostgres'),
            hint: t('vectorStorePostgresHint'),
          },
          {
            value: VectorStoreKindSchema.enum.qdrant,
            label: t('vectorStoreQdrant'),
            hint: t('vectorStoreQdrantHint'),
          },
        ]}
        onChange={(store) => form.set('vectorStore', store)}
        warning={
          vectorStoreMoved(values, saved) ? t('vectorStoreChanged') : undefined
        }
      />
      {values.vectorStore === 'qdrant' && (
        <>
          <AdminTextField
            {...form.field('qdrantUrl')}
            label={t('qdrantUrl')}
            hint={t('qdrantUrlHint')}
            mono
            inputMode="url"
            value={values.qdrantUrl}
            onChange={(value) => form.set('qdrantUrl', value)}
          />
          <SecretField
            {...form.field('qdrantApiKey')}
            label={t('qdrantApiKey')}
            hint={t('qdrantApiKeyHint')}
            isSet={saved.qdrant?.apiKeySet ?? false}
            lastFour={saved.qdrant?.apiKeyLast4}
            value={values.qdrantApiKey}
            onChange={(value) => form.set('qdrantApiKey', value)}
          />
        </>
      )}
    </>
  );
}

/**
 * The self-learning group under the system settings: the size of the memory index in every step of a run, the
 * vector store, the spend cap, attempts, past tasks and quality bounds of a training, and the nightly run review,
 * saved by one send.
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
        className="text-heading font-semibold outline-none"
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
          initialValues={valuesOf(data)}
          validate={selfLearningSettingsRules}
          hasChange={(values) => {
            const read = valuesOf(data);
            return (
              NUMBER_FIELDS.some(({ name }) => values[name] !== read[name]) ||
              values.nightlyReview !== read.nightlyReview ||
              vectorStoreMoved(values, data.vectorStore) ||
              (values.vectorStore === 'qdrant' &&
                typedKey(values.qdrantApiKey).apiKey !== undefined)
            );
          }}
          onSubmit={save}
          secretFields={['qdrantApiKey']}
          submitLabel={t('save')}
          savedText={t('saved')}
          onSaved={settings.reload}
          logEvent="admin: self-learning settings"
        >
          {(form) => (
            <>
              {NUMBER_FIELDS.map(({ name, inputMode }) => (
                <Fragment key={name}>
                  <AdminTextField
                    {...form.field(name)}
                    label={t(name)}
                    hint={t(`${name}Hint`)}
                    inputMode={inputMode}
                    inputClassName="w-24"
                    value={form.values[name]}
                    onChange={(value) => form.set(name, value)}
                  />
                  {name === 'memoryIndexTokens' && (
                    <VectorStoreFields form={form} saved={data.vectorStore} />
                  )}
                </Fragment>
              ))}
              <div className="flex flex-col gap-0.5">
                <Label className="flex w-fit items-center gap-2 text-ui font-medium text-foreground touch:min-h-10">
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

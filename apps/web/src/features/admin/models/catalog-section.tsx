'use client';

import { settingsHeading } from '@/lib/focus';
import { useId, useState } from 'react';
import { BoxIcon, PlusIcon } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  AccessErrorCode,
  type CatalogModel,
  type ModelDefaults,
  type ModelProviderView,
  PRICE_FIELDS,
  type PriceRates,
} from '@overture-os/contracts';
import { StateBadge } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import type { Resource } from '@/hooks/use-resource';
import { adminApi } from '@/features/admin/admin-api';
import { modelUnavailableReason } from '@/components/model-options';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import type { Formatter } from '@/i18n/formats';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import { CAPTION } from '@/components/admin-form';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { SavingSwitch } from '@/components/saving-switch';
import {
  DataTable,
  resourceTableState,
  type DataTableColumn,
  type DataTableRow,
} from '@/components/data-table';
import { ModelDialog } from './model-dialog';
import type { ModelsTranslator } from '@/i18n/catalog';

const priceCells = (format: Formatter, prices: PriceRates): string[] =>
  PRICE_FIELDS.map((field) => format.number(prices[field], 'usdPrice'));

/** An embedding model has the input price only: output and both cache prices read «—» (MP-03). */
const embeddingPriceCells = (
  format: Formatter,
  inputUsdPerMTok: number,
): string[] =>
  PRICE_FIELDS.map((field) =>
    field === 'inputUsdPerMTok'
      ? format.number(inputUsdPerMTok, 'usdPrice')
      : '—',
  );

/** MP-03: the catalogue by id, so the models of one provider stand together. */
const byId = (
  models: readonly CatalogModel[],
  locale: string,
): CatalogModel[] =>
  [...models].sort((a, b) => a.id.localeCompare(b.id, locale));

/**
 * enterprise-access MC-30 with model-providers MC-7: the removal body names the personal denies removed with
 * the model, and a default model adds its consequence.
 */
function removeBodyOf(
  t: ModelsTranslator,
  model: CatalogModel,
  defaults: ModelDefaults | undefined,
): string {
  const body = t('catalog.removeBody');
  if (defaults?.chatModel === model.id)
    return `${body} ${t('catalog.defaultChat')}`;
  if (defaults?.embeddingModel === model.id)
    return `${body} ${t('catalog.defaultEmbedding')}`;
  return body;
}

/** One line of text in a column that gives way: cut at the end, whole in the tooltip. */
function Truncated({ text }: { text: string }) {
  return (
    <span className="block truncate" title={text}>
      {text}
    </span>
  );
}

/** MK-05, MC-5: what turning off a default model stops; `null` — the model is no default. */
function offConsequence(
  t: ModelsTranslator,
  model: CatalogModel,
  defaults: ModelDefaults | undefined,
): string | null {
  if (defaults?.chatModel === model.id) return t('catalog.offChat');
  if (defaults?.embeddingModel === model.id) return t('catalog.offEmbedding');
  return null;
}

/** A dialog keeps its model while it closes, so its content does not change during the exit animation. */
type DialogState = { open: boolean; model: CatalogModel | null };

const CLOSED: DialogState = { open: false, model: null };

type CatalogSectionProps = {
  catalog: Resource<CatalogModel[]>;
  /** `undefined` while the providers' read is loading or failed: then no row is marked "No provider". */
  providers: readonly ModelProviderView[] | undefined;
  defaults: ModelDefaults | undefined;
  /** Re-reads the whole "Models" section after any change of this block (KD-1). */
  reloadAll: () => void;
};

/**
 * UXRD MP-03: the model catalogue with provider, purpose and prices, "Add model", "Edit" and
 * "Remove from catalog". The data come from `ModelsScreen`.
 */
export function CatalogSection({
  catalog,
  providers,
  defaults,
  reloadAll,
}: CatalogSectionProps) {
  const t = useTranslations('admin.models');
  const tPrice = useTranslations('admin.models.dialog.price');
  const locale = useLocale();
  const headingId = useId();
  const format = useFormatter();
  const needsProviderId = useId();
  const [editing, setEditing] = useState<DialogState>(CLOSED);
  const [removing, setRemoving] = useState<DialogState>(CLOSED);
  const [turningOff, setTurningOff] = useState<DialogState>(CLOSED);
  const noProviders = providers !== undefined && providers.length === 0;

  const removeModel = async (model: CatalogModel): Promise<void> => {
    try {
      await adminApi.models.remove(model.id);
    } catch (error) {
      // design-admin.md, Error handling: a model already gone is the outcome asked for; the re-read shows it.
      if (
        !isApiRequestError(error) ||
        error.code !== AccessErrorCode.MODEL_NOT_FOUND
      )
        throw error;
      logger.warn('admin: model remove: already gone', describeApiError(error));
    } finally {
      reloadAll();
    }
    toast.success(t('catalog.removed'));
  };

  /** MK-05: one field saved in place; the section is read again after the answer, a refusal stays at the switch. */
  const saveField = async (
    model: CatalogModel,
    body: { main: boolean } | { enabled: boolean },
  ): Promise<void> => {
    try {
      await adminApi.models.update(model.id, body);
    } finally {
      reloadAll();
    }
  };

  const providerCell = (model: CatalogModel) => {
    const missing =
      providers !== undefined &&
      modelUnavailableReason(model.id, providers) === 'provider_missing';
    return (
      <span key="provider" className="flex items-center gap-2">
        <Truncated text={model.provider} />
        {missing && (
          <StateBadge state="action">{t('catalog.noProvider')}</StateBadge>
        )}
      </span>
    );
  };

  /**
   * CW-02, MC-2, MK-05: the window or the output limit in the page's number format; «not set» without one; «—» for
   * an embedding model.
   */
  const tokensCell = (key: string, tokens: number | null | undefined) => {
    if (tokens === undefined) return '—';
    if (tokens === null)
      return (
        <span key={key} className="text-muted-foreground">
          {t('catalog.noWindow')}
        </span>
      );
    return format.number(tokens);
  };

  /** MK-05: «Main» for a chat model, «—» for an embedding model; «On» for every model, asking first for a default one. */
  const switchCells = (model: CatalogModel) => [
    model.purpose === 'chat' ? (
      <SavingSwitch
        key="main"
        label={t('catalog.mainSwitch', { model: model.name })}
        labelHidden
        checked={model.main}
        onSave={(main) => saveField(model, { main })}
        logEvent="admin: model main"
      />
    ) : (
      '—'
    ),
    <SavingSwitch
      key="enabled"
      label={t('catalog.enabledSwitch', { model: model.name })}
      labelHidden
      checked={model.enabled}
      onSave={(enabled) => saveField(model, { enabled })}
      logEvent="admin: model enable"
      confirmOff={
        offConsequence(t, model, defaults) === null
          ? undefined
          : () => setTurningOff({ open: true, model })
      }
    />,
  ];

  const columns: readonly DataTableColumn[] = [
    { header: t('catalog.model') },
    { header: t('dialog.provider') },
    { header: t('dialog.purpose') },
    { header: t('catalog.window'), align: 'end' },
    { header: t('catalog.output'), align: 'end' },
    ...PRICE_FIELDS.map((field) => ({
      header: tPrice(field),
      align: 'end' as const,
    })),
    { header: t('catalog.main') },
    { header: t('catalog.enabled') },
  ];

  const toRow = (model: CatalogModel): DataTableRow => ({
    key: model.id,
    name: model.name,
    cells: [
      <span key="model" className="flex min-w-0 flex-col py-1">
        <span className="wrap-anywhere whitespace-normal" title={model.name}>
          {model.name}
        </span>
        <span
          className={cn(CAPTION, 'truncate font-mono text-muted-foreground')}
          title={model.id}
        >
          {model.id}
        </span>
      </span>,
      providerCell(model),
      model.purpose === 'chat'
        ? t('catalog.chatPurpose', {
            reasoning: model.reasoningLevels.length > 0 ? 'yes' : 'no',
            vision: model.vision ? 'yes' : 'no',
            pdf: model.pdfInput ? 'yes' : 'no',
            tools: model.toolCalling ? 'yes' : 'no',
          })
        : t('catalog.embeddingPurpose', { dimensions: model.dimensions }),
      tokensCell(
        'window',
        model.purpose === 'chat' ? model.contextWindowTokens : undefined,
      ),
      tokensCell(
        'output',
        model.purpose === 'chat' ? model.maxOutputTokens : undefined,
      ),
      ...(model.purpose === 'chat'
        ? priceCells(format, model.prices)
        : embeddingPriceCells(format, model.inputUsdPerMTok)),
      ...switchCells(model),
    ],
    nested:
      model.purpose !== 'chat' || model.longContext === null
        ? undefined
        : [
            {
              key: `${model.id}:long`,
              cells: [
                <Truncated
                  key="above"
                  text={t('catalog.above', {
                    threshold: format.number(
                      model.longContext.aboveInputTokens,
                    ),
                  })}
                />,
                '',
                '',
                '',
                '',
                ...priceCells(format, model.longContext.prices),
                '',
                '',
              ],
            },
          ],
    actions: [
      {
        label: t('dialog.edit'),
        onSelect: () => setEditing({ open: true, model }),
      },
      {
        label: t('catalog.remove'),
        onSelect: () => setRemoving({ open: true, model }),
      },
    ],
  });

  const state = resourceTableState(
    catalog,
    t('catalog.loadFailed'),
    (data) => ({
      rows: byId(data, locale).map(toRow),
      empty: {
        Icon: BoxIcon,
        title: t('catalog.empty'),
        description: noProviders
          ? t('catalog.emptyNoProviders')
          : t('catalog.emptyDescription'),
      },
    }),
  );

  const removed = removing.model;
  const offModel = turningOff.model;

  return (
    <section
      aria-labelledby={headingId}
      className="model-catalog @container flex flex-col gap-3"
    >
      {/* Below 768 px the button goes on its own line under the heading. */}
      <div className="flex flex-col items-start gap-2 md:flex-row md:items-center md:justify-between">
        <h2
          id={headingId}
          {...settingsHeading('model-catalog')}
          className="text-heading font-semibold outline-none"
        >
          {t('catalogTitle')}
        </h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="aria-disabled:opacity-50"
          aria-disabled={noProviders || undefined}
          aria-describedby={noProviders ? needsProviderId : undefined}
          title={noProviders ? t('addModelNeedsProvider') : undefined}
          onClick={() => {
            if (!noProviders) setEditing({ open: true, model: null });
          }}
        >
          <PlusIcon aria-hidden />
          {t('addModel')}
          {noProviders && (
            <span id={needsProviderId} className="sr-only">
              {t('addModelNeedsProvider')}
            </span>
          )}
        </Button>
      </div>
      {(catalog.data?.length ?? 0) > 0 && (
        <div className={cn(CAPTION, 'flex flex-col text-muted-foreground')}>
          <p>{t('dialog.priceUnit')}</p>
          <p>{t('catalog.newPrices')}</p>
        </div>
      )}
      <DataTable
        caption={t('catalogTitle')}
        columns={columns}
        state={state}
        actionsAs="menu"
      />
      <ModelDialog
        open={editing.open}
        onOpenChange={(open) => setEditing((current) => ({ ...current, open }))}
        model={editing.model}
        providers={providers ?? []}
        defaults={defaults}
        reloadAll={reloadAll}
      />
      {offModel !== null && (
        <ConfirmDialog
          open={turningOff.open}
          onOpenChange={(open) =>
            setTurningOff((current) => ({ ...current, open }))
          }
          title={t('catalog.offTitle', { model: offModel.name })}
          body={offConsequence(t, offModel, defaults) ?? ''}
          confirmLabel={t('catalog.off')}
          onConfirm={() => saveField(offModel, { enabled: false })}
          logEvent="admin: model enable"
        />
      )}
      {removed !== null && (
        <ConfirmDialog
          open={removing.open}
          onOpenChange={(open) =>
            setRemoving((current) => ({ ...current, open }))
          }
          title={t('catalog.removeTitle', { name: removed.name })}
          body={removeBodyOf(t, removed, defaults)}
          confirmLabel={t('catalog.remove')}
          onConfirm={() => removeModel(removed)}
          logEvent="admin: model remove"
          // The row and its «⋯», which opened the dialog, leave with the model.
          focusTitleAfterConfirm
        />
      )}
    </section>
  );
}

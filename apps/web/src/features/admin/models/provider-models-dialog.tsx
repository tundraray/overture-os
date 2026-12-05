'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ChevronRightIcon,
  LoaderCircle,
  RotateCwIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type {
  ModelDefaults,
  ModelProviderView,
  ModelPurpose,
  ProviderModel,
  ProviderModelsLoad,
} from '@overture-os/contracts';
import {
  AdminSelectField,
  AdminTextField,
  CAPTION,
  FormError,
  type AdminFormApi,
} from '@/components/admin-form';
import { StateBadge } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFoundAnnouncement } from '@/components/model-list';
import { adminApi } from '@/features/admin/admin-api';
import { useShellServices } from '@/features/shell/shell-actions';
import { useIsMobile } from '@/hooks/use-mobile';
import { useResource, type Resource } from '@/hooks/use-resource';
import type { Formatter } from '@/i18n/formats';
import { failedText } from '@/i18n/server-text';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { foldForMatch } from '@/lib/fold-for-match';
import {
  fieldErrorText,
  type FieldRuleKey,
  type ModelValues,
} from '@/lib/form-rules';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import {
  ChatModelFields,
  ChatPrices,
  EmbeddingPrice,
  LongContextPrices,
  NEW_CHAT_FIELDS,
  NO_PRICES,
  PRICES,
  createBodyOf,
  priceText,
  setPurpose,
  tokensText,
} from './model-fields';
import { notifyAdded } from './model-dialog';
import { addRefusalOf, needsInput, reviewErrors } from './provider-models';

const LOG_EVENT = 'admin: provider models';

/** A row of the review step: what the provider reported, with the administrator's edits (KD-3). */
function reviewValuesOf(
  format: Formatter,
  provider: string,
  model: ProviderModel,
): ModelValues {
  const modelName = model.id.slice(provider.length + 1);
  const price = (usd: number | null): string =>
    usd === null ? '' : priceText(format, usd);
  const base = {
    provider,
    modelName,
    name: model.name ?? modelName,
    longContext: null,
    dimensions: '',
  };
  if (model.purpose === 'embedding')
    return {
      ...base,
      purpose: 'embedding',
      prices: {
        ...NO_PRICES,
        inputUsdPerMTok: price(model.prices.inputUsdPerMTok),
      },
      ...NEW_CHAT_FIELDS,
    };
  return {
    ...base,
    purpose: 'chat',
    prices: {
      inputUsdPerMTok: price(model.prices.inputUsdPerMTok),
      outputUsdPerMTok: price(model.prices.outputUsdPerMTok),
      cacheWriteUsdPerMTok: price(model.prices.cacheWriteUsdPerMTok),
      cacheReadUsdPerMTok: price(model.prices.cacheReadUsdPerMTok),
    },
    description: model.description ?? '',
    toolCalling: model.toolCalling,
    vision: model.vision,
    pdfInput: model.pdfInput,
    reasoningLevels: model.reasoningLevels,
    contextWindowTokens: tokensText(model.contextWindowTokens),
    maxOutputTokens: tokensText(model.maxOutputTokens),
  };
}

/** A field error as a row keeps it: a rule's key is translated when shown; a server refusal arrives as text. */
type ShownError = { rule: FieldRuleKey } | { text: string };

type RowErrors = Readonly<Record<string, Partial<Record<string, ShownError>>>>;

const displayName = (model: ProviderModel): string => model.name ?? model.id;

type ProviderModelsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: ModelProviderView;
  /** The saved defaults: added models of a purpose without one offer "Make default"; unknown — not offered. */
  defaults: ModelDefaults | undefined;
  /** Re-reads the catalogue, the providers and the defaults after the models were added. */
  reloadAll: () => void;
};

/**
 * MK-02, MK-03 (KD-3): "Load models" of a provider — the steps "Pick" and "Review" in one window. The window's body
 * mounts with the window and goes with it, so each opening reads the provider's list anew and keeps no ticks or
 * edits (Invariant 1).
 */
export function ProviderModelsDialog({
  open,
  onOpenChange,
  provider,
  defaults,
  reloadAll,
}: ProviderModelsDialogProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 880 px on both steps, at most 85 % of the window: the filter and the footer stay, the table scrolls. */}
      <DialogContent
        initialFocus={searchRef}
        className="flex max-h-[85dvh] flex-col sm:max-w-220 max-md:h-[92dvh]"
      >
        <ProviderModelsBody
          provider={provider}
          defaults={defaults}
          searchRef={searchRef}
          close={() => onOpenChange(false)}
          reloadAll={reloadAll}
        />
      </DialogContent>
    </Dialog>
  );
}

type BodyProps = {
  provider: ModelProviderView;
  defaults: ModelDefaults | undefined;
  searchRef: RefObject<HTMLInputElement | null>;
  close: () => void;
  reloadAll: () => void;
};

function ProviderModelsBody({
  provider,
  defaults,
  searchRef,
  close,
  reloadAll,
}: BodyProps) {
  const t = useTranslations('admin.models');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const idPrefix = useId();
  const name = provider.name;
  const list = useResource(
    () => adminApi.modelProviders.models(name),
    `provider-models:${name}`,
  );
  const [step, setStep] = useState<'pick' | 'review'>('pick');
  const [query, setQuery] = useState('');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [edits, setEdits] = useState<Readonly<Record<string, ModelValues>>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<RowErrors>({});
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set());
  const [formError, setFormError] = useState<ReactNode>(null);
  const [adding, setAdding] = useState(false);
  // Where focus goes once the next render is on screen; runs after `FormError` took focus, so it wins.
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);
  useEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    target()?.focus();
  });

  const loaded: ProviderModelsLoad | undefined = list.data;
  useLoadedAnnouncement(loaded);
  const models = loaded?.result === 'works' ? loaded.models : [];
  const rows = models.filter((model) => ticked.has(model.id));
  const fieldId = (model: ProviderModel, key: string): string =>
    `${idPrefix}-${models.indexOf(model)}-${key}`;
  const byId = (id: string) => () => document.getElementById(id);

  const toPick = (): void => {
    setStep('pick');
    setFormError(null);
    focusNext.current = () => searchRef.current;
  };

  const toReview = (): void => {
    if (ticked.size === 0) return;
    setEdits((current) => {
      const next = { ...current };
      for (const model of models)
        if (ticked.has(model.id) && next[model.id] === undefined)
          next[model.id] = reviewValuesOf(format, name, model);
      return next;
    });
    setStep('review');
    // UXRD Accessibility: the first empty required field drawn in a row, else "Add".
    focusNext.current = () =>
      document.querySelector<HTMLElement>(
        `[data-review="${idPrefix}"] [data-required-empty]`,
      ) ?? document.getElementById(`${idPrefix}-add`);
  };

  const remove = (model: ProviderModel): void => {
    const index = rows.indexOf(model);
    const neighbour = rows[index + 1] ?? rows[index - 1];
    setTicked((current) => {
      const next = new Set(current);
      next.delete(model.id);
      return next;
    });
    if (neighbour === undefined) toPick();
    else focusNext.current = byId(fieldId(neighbour, 'name'));
  };

  const rowApi = (model: ProviderModel): AdminFormApi<ModelValues> => {
    const clearError = (key: string): void =>
      setErrors((current) => ({
        ...current,
        [model.id]: { ...current[model.id], [key]: undefined },
      }));
    const shown = errors[model.id] ?? {};
    return {
      values: edits[model.id],
      set: (key, value) => {
        setEdits((current) => ({
          ...current,
          [model.id]: { ...current[model.id], [key]: value },
        }));
        clearError(String(key));
      },
      clearError,
      field: (key) => {
        const error = shown[key];
        return {
          id: fieldId(model, key),
          error:
            error === undefined
              ? undefined
              : 'rule' in error
                ? fieldErrorText(tErrors, error.rule)
                : error.text,
        };
      },
      saving: adding,
    };
  };

  /** MC-3: "{model} has no “{field}”", the field named by its label in the dialog. */
  const fieldLabel = (key: string): string => {
    const labels: Record<string, string> = {
      name: t('dialog.name'),
      dimensions: t('dialog.dimensions'),
      contextWindowTokens: t('dialog.contextWindow'),
      maxOutputTokens: t('dialog.maxOutputTokens'),
      aboveInputTokens: t('dialog.threshold'),
      description: t('dialog.description'),
      ...Object.fromEntries(
        PRICES.flatMap((field) => [
          [field, t(`dialog.price.${field}`)],
          [`long.${field}`, t(`dialog.price.${field}`)],
        ]),
      ),
    };
    return labels[key] ?? key;
  };

  const showFieldErrors = (
    shown: RowErrors,
    first: { model: ProviderModel; field: string },
  ): void => {
    setErrors(shown);
    setExpanded((current) => new Set([...current, ...Object.keys(shown)]));
    setFormError(
      t('load.missing', {
        model: displayName(first.model),
        field: fieldLabel(first.field),
      }),
    );
    focusNext.current = () =>
      document.querySelector<HTMLElement>(
        `[data-review="${idPrefix}"] [aria-invalid="true"]`,
      );
  };

  const add = async (): Promise<void> => {
    if (adding) return;
    setFormError(null);
    const checked: Record<string, Partial<Record<string, ShownError>>> = {};
    let first: { model: ProviderModel; field: string } | null = null;
    for (const model of rows) {
      const found = Object.entries(reviewErrors(edits[model.id])).flatMap(
        ([field, rule]) => (rule === undefined ? [] : [[field, { rule }]]),
      );
      if (found.length === 0) continue;
      checked[model.id] = Object.fromEntries(found);
      first ??= { model, field: String(found[0][0]) };
    }
    if (first !== null) {
      showFieldErrors(checked, first);
      return;
    }
    setErrors({});
    setAdding(true);
    try {
      const added = await adminApi.models.create({
        models: rows.map((model) => createBodyOf(edits[model.id])),
      });
      logger.info(`${LOG_EVENT}: added`, {
        provider: name,
        count: added.length,
      });
      close();
      reloadAll();
      notifyAdded(
        t,
        t('load.added', { count: added.length }),
        added.map((model) => model.purpose),
        defaults,
      );
    } catch (error) {
      if (isApiRequestError(error))
        logger.warn(`${LOG_EVENT}: add refused`, describeApiError(error));
      else logger.error(`${LOG_EVENT}: add failed`, { error });
      const refusal = addRefusalOf(error);
      const model =
        refusal.target === 'field'
          ? rows[refusal.row]
          : refusal.target === 'taken'
            ? rows.find((row) => row.id === refusal.model)
            : undefined;
      if (refusal.target === 'field' && model !== undefined)
        showFieldErrors(
          { [model.id]: { [refusal.field]: { text: refusal.text } } },
          { model, field: refusal.field },
        );
      else if (refusal.target === 'taken' && model !== undefined) {
        setTaken((current) => new Set([...current, model.id]));
        setFormError(t('load.taken', { model: displayName(model) }));
        focusNext.current = byId(fieldId(model, 'remove'));
      } else setFormError(failedText(tErrors, 'add_models', error));
    } finally {
      setAdding(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="wrap-break-word">
          {t('load.title', { name })}
        </DialogTitle>
        <DialogDescription>
          {step === 'pick' ? t('load.pickIntro') : t('load.reviewIntro')}
        </DialogDescription>
      </DialogHeader>
      {step === 'pick' ? (
        <PickStep
          provider={name}
          list={list}
          query={query}
          onQuery={setQuery}
          searchRef={searchRef}
          ticked={ticked}
          onTicked={setTicked}
          onNext={toReview}
          close={close}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          <div
            data-review={idPrefix}
            className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1"
          >
            <fieldset disabled={adding} className="contents">
              <ReviewTable
                rows={rows}
                provider={provider}
                rowApi={rowApi}
                fieldId={fieldId}
                expanded={expanded}
                onExpanded={setExpanded}
                taken={taken}
                onRemove={remove}
              />
            </fieldset>
          </div>
          {formError !== null && <FormError>{formError}</FormError>}
          <span role="status" className="sr-only">
            {adding ? t('load.adding') : ''}
          </span>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:items-center">
            <Button
              type="button"
              variant="outline"
              disabled={adding}
              onClick={toPick}
            >
              {t('load.back')}
            </Button>
            <div className="flex flex-col-reverse gap-2 md:ml-auto md:flex-row">
              <Button
                type="button"
                variant="outline"
                disabled={adding}
                onClick={close}
              >
                {tCommon('cancel')}
              </Button>
              <Button
                id={`${idPrefix}-add`}
                type="button"
                disabled={adding}
                onClick={() => void add()}
              >
                {adding && (
                  <LoaderCircle className="animate-spin" aria-hidden />
                )}
                {adding
                  ? t('load.adding')
                  : t('load.add', { count: rows.length })}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

type PickStepProps = {
  provider: string;
  list: Resource<ProviderModelsLoad>;
  query: string;
  onQuery: (query: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  ticked: ReadonlySet<string>;
  onTicked: (ticked: ReadonlySet<string>) => void;
  onNext: () => void;
  close: () => void;
};

/** MK-02: the provider's list with the filter, ticks, the counter and "Next". */
function PickStep({
  provider,
  list,
  query,
  onQuery,
  searchRef,
  ticked,
  onTicked,
  onNext,
  close,
}: PickStepProps) {
  const t = useTranslations('admin.models');
  const tCommon = useTranslations('common');
  const hintId = useId();
  const loaded = list.data;
  const models = loaded?.result === 'works' ? loaded.models : [];
  const folded = foldForMatch(query.trim());
  const shown = models.filter(
    (model) =>
      folded === '' ||
      foldForMatch(model.name ?? '').includes(folded) ||
      foldForMatch(model.id).includes(folded),
  );
  useFoundAnnouncement(query, shown.length);
  const nothingTicked = ticked.size === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={searchRef}
          type="search"
          value={query}
          placeholder={t('load.find')}
          aria-label={t('load.find')}
          autoComplete="off"
          className="pl-9"
          onChange={(event) => onQuery(event.target.value)}
        />
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <PickTable
          provider={provider}
          list={list}
          shown={shown}
          filtered={folded !== ''}
          ticked={ticked}
          onTicked={onTicked}
        />
      </div>
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <p className="text-sm text-muted-foreground">
          {t('load.selected', { count: ticked.size })}
        </p>
        <div className="flex flex-col-reverse gap-2 md:ml-auto md:flex-row">
          <Button type="button" variant="outline" onClick={close}>
            {tCommon('cancel')}
          </Button>
          <Button
            type="button"
            aria-disabled={nothingTicked}
            aria-describedby={nothingTicked ? hintId : undefined}
            className="aria-disabled:opacity-50"
            onClick={onNext}
          >
            {t('load.next')}
          </Button>
          <span id={hintId} className="sr-only">
            {t('load.nextHint')}
          </span>
        </div>
      </div>
    </div>
  );
}

/** "Models loaded: {N}" once per answer of the provider (UXRD Accessibility); the outcome is logged here. */
function useLoadedAnnouncement(loaded: ProviderModelsLoad | undefined): void {
  const { announcer } = useShellServices();
  useEffect(() => {
    if (loaded === undefined) return;
    if (loaded.result !== 'works') {
      // The provider's `message` is a foreign system's text: it is shown, never logged.
      logger.info(`${LOG_EVENT}: loaded`, { result: loaded.result });
      return;
    }
    logger.info(`${LOG_EVENT}: loaded`, {
      result: loaded.result,
      count: loaded.models.length,
    });
    announcer
      .getState()
      .announce('announce.modelsLoaded', { count: loaded.models.length });
  }, [loaded, announcer]);
}

const HEAD_TEXT = 'text-xs leading-4 font-medium text-muted-foreground';
const HEAD = cn('h-8 px-2', HEAD_TEXT);
const CELL = 'px-2 py-1.5 align-middle';
const SKELETON_WIDTHS = ['w-1/2', 'w-2/3', 'w-2/5', 'w-3/5', 'w-1/3', 'w-1/2'];

type PickTableProps = {
  provider: string;
  list: Resource<ProviderModelsLoad>;
  shown: readonly ProviderModel[];
  filtered: boolean;
  ticked: ReadonlySet<string>;
  onTicked: (ticked: ReadonlySet<string>) => void;
};

/** data-table, "Selection row": the states of the list (MK-02) and the ticks. */
function PickTable({
  provider,
  list,
  shown,
  filtered,
  ticked,
  onTicked,
}: PickTableProps) {
  const t = useTranslations('admin.models');
  const tCommon = useTranslations('common');
  const loaded = list.data;

  if (
    list.status === 'error' ||
    (loaded !== undefined && loaded.result !== 'works')
  )
    return (
      <div
        role="alert"
        className="flex flex-col items-center gap-3 py-8 text-center text-sm leading-5 text-foreground"
      >
        <p className="wrap-break-word">
          {loaded === undefined || loaded.result === 'works'
            ? tCommon('modelList.loadFailed')
            : loaded.result === 'key_rejected'
              ? t('providers.keyRejectedWith', { message: loaded.message })
              : t('providers.unreachableWith', { message: loaded.message })}
        </p>
        <Button variant="outline" size="sm" onClick={list.reload}>
          <RotateCwIcon aria-hidden />
          {tCommon('modelList.retry')}
        </Button>
      </div>
    );

  if (loaded === undefined)
    return (
      <div role="status" aria-label={t('load.loading', { name: provider })}>
        <Table aria-hidden className="text-sm">
          <TableBody>
            {SKELETON_WIDTHS.map((width, index) => (
              <TableRow key={index} className="h-9 hover:bg-transparent">
                <TableCell className={cn(CELL, 'w-8')}>
                  <Skeleton className="size-4" />
                </TableCell>
                <TableCell className={CELL}>
                  <Skeleton className={cn('h-3', width)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );

  if (loaded.models.length === 0)
    return (
      <p className="py-12 text-center text-sm text-muted-foreground">
        {t('load.empty')}
      </p>
    );

  const available = shown.filter((model) => !model.inCatalogue);
  const tickedShown = available.filter((model) => ticked.has(model.id));
  const all = available.length > 0 && tickedShown.length === available.length;
  const toggle = (ids: readonly string[], on: boolean): void => {
    const next = new Set(ticked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onTicked(next);
  };

  return (
    <Table className="text-sm text-foreground">
      <TableCaption className="sr-only">
        {t('load.title', { name: provider })}
      </TableCaption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className={cn(HEAD, 'w-8')}>
            <Checkbox
              aria-label={t('load.selectAll')}
              checked={all}
              indeterminate={!all && tickedShown.length > 0}
              disabled={available.length === 0}
              onCheckedChange={() =>
                toggle(
                  available.map((model) => model.id),
                  !all,
                )
              }
            />
          </TableHead>
          <TableHead scope="col" className={HEAD}>
            {t('catalog.model')}
          </TableHead>
          <TableHead scope="col" className={cn(HEAD, 'max-md:hidden')}>
            <span className="sr-only">{t('dialog.purpose')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {shown.length === 0 ? (
          <TableRow className="h-9 hover:bg-transparent">
            <TableCell colSpan={3} className="px-2 text-muted-foreground">
              {filtered ? t('load.nothing') : t('load.empty')}
            </TableCell>
          </TableRow>
        ) : (
          shown.map((model) => {
            const on = ticked.has(model.id);
            const purpose =
              model.purpose === 'embedding' ? t('dialog.embedding') : null;
            return (
              <TableRow
                key={model.id}
                className={cn(
                  'hover:bg-transparent',
                  !model.inCatalogue && 'cursor-pointer hover:bg-accent',
                )}
                onClick={() => {
                  if (!model.inCatalogue) toggle([model.id], !on);
                }}
              >
                <TableCell className={cn(CELL, 'w-8')}>
                  <Checkbox
                    aria-label={displayName(model)}
                    checked={on}
                    disabled={model.inCatalogue}
                    onClick={(event) => event.stopPropagation()}
                    onCheckedChange={(checked) => toggle([model.id], checked)}
                  />
                </TableCell>
                <TableCell className={cn(CELL, 'whitespace-normal')}>
                  <span className="flex min-w-0 flex-col">
                    <span className="wrap-break-word">
                      {displayName(model)}
                    </span>
                    <span
                      className={cn(
                        CAPTION,
                        'font-mono break-all text-muted-foreground',
                      )}
                    >
                      {model.id}
                    </span>
                    {(purpose !== null || model.inCatalogue) && (
                      <span className="mt-0.5 flex flex-wrap items-center gap-2 md:hidden">
                        {purpose !== null && (
                          <span
                            className={cn(CAPTION, 'text-muted-foreground')}
                          >
                            {purpose}
                          </span>
                        )}
                        {model.inCatalogue && (
                          <StateBadge variant="source">
                            {t('load.inCatalog')}
                          </StateBadge>
                        )}
                      </span>
                    )}
                  </span>
                </TableCell>
                <TableCell className={cn(CELL, 'max-md:hidden')}>
                  <span className="flex items-center justify-end gap-3">
                    {purpose !== null && (
                      <span className="text-muted-foreground">{purpose}</span>
                    )}
                    {model.inCatalogue && (
                      <StateBadge variant="source">
                        {t('load.inCatalog')}
                      </StateBadge>
                    )}
                  </span>
                </TableCell>
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}

type ReviewTableProps = {
  rows: readonly ProviderModel[];
  provider: ModelProviderView;
  rowApi: (model: ProviderModel) => AdminFormApi<ModelValues>;
  fieldId: (model: ProviderModel, key: string) => string;
  expanded: ReadonlySet<string>;
  onExpanded: (expanded: ReadonlySet<string>) => void;
  taken: ReadonlySet<string>;
  onRemove: (model: ProviderModel) => void;
};

/** The review row's grid: chevron, name, purpose, four prices, remove; below 768 px — chevron, name, remove. */
const REVIEW_GRID =
  'grid grid-cols-[1.75rem_minmax(0,1fr)_1.75rem] items-start gap-2 md:grid-cols-[1.75rem_minmax(10rem,1fr)_8rem_repeat(4,5.5rem)_1.75rem]';

/** data-table, "Edit row" (MK-03): one row per ticked model, the rest of its fields under it. */
function ReviewTable({
  rows,
  provider,
  rowApi,
  fieldId,
  expanded,
  onExpanded,
  taken,
  onRemove,
}: ReviewTableProps) {
  const t = useTranslations('admin.models');
  const mobile = useIsMobile();
  return (
    <div className="flex flex-col">
      {!mobile && (
        <div aria-hidden className={cn(REVIEW_GRID, 'pb-1')}>
          <span />
          <span className={HEAD_TEXT}>{t('catalog.model')}</span>
          <span className={HEAD_TEXT}>{t('dialog.purpose')}</span>
          <span className="col-span-4 flex flex-col gap-0.5">
            <span className={cn(CAPTION, 'text-muted-foreground')}>
              {t('dialog.priceUnit')}
            </span>
            <span className="grid grid-cols-4 gap-2">
              {PRICES.map((field) => (
                <span key={field} className={HEAD_TEXT}>
                  {t(`dialog.price.${field}`)}
                </span>
              ))}
            </span>
          </span>
          <span />
        </div>
      )}
      <ul className="flex flex-col divide-y divide-border border-t border-border">
        {rows.map((model) => (
          <ReviewRow
            key={model.id}
            model={model}
            provider={provider}
            form={rowApi(model)}
            fieldId={fieldId}
            mobile={mobile}
            open={expanded.has(model.id)}
            onOpen={(open) => {
              const next = new Set(expanded);
              if (open) next.add(model.id);
              else next.delete(model.id);
              onExpanded(next);
            }}
            taken={taken.has(model.id)}
            onRemove={() => onRemove(model)}
          />
        ))}
      </ul>
    </div>
  );
}

type ReviewRowProps = {
  model: ProviderModel;
  provider: ModelProviderView;
  form: AdminFormApi<ModelValues>;
  fieldId: (model: ProviderModel, key: string) => string;
  mobile: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  taken: boolean;
  onRemove: () => void;
};

function ReviewRow({
  model,
  provider,
  form,
  fieldId,
  mobile,
  open,
  onOpen,
  taken,
  onRemove,
}: ReviewRowProps) {
  const t = useTranslations('admin.models');
  const { values } = form;
  const title = values.name.trim() === '' ? model.id : values.name;
  const cell = (column: string): string =>
    t('load.cell', { column, model: title });
  const purposes: readonly ModelPurpose[] = provider.servesEmbeddings
    ? ['chat', 'embedding']
    : ['chat'];
  // Below 768 px every field is in the expanded part; above it an embedding row shows all of its fields in the row.
  const expandable = mobile || values.purpose === 'chat';

  return (
    <li className="flex flex-col gap-3 py-2">
      <div className={REVIEW_GRID}>
        {expandable ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="mt-1"
            aria-expanded={open}
            aria-label={t('load.allFields', { model: title })}
            onClick={() => onOpen(!open)}
          >
            <ChevronRightIcon aria-hidden className={cn(open && 'rotate-90')} />
          </Button>
        ) : (
          <span />
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <CellInput
            form={form}
            field="name"
            label={cell(t('catalog.model'))}
          />
          <span
            className={cn(CAPTION, 'font-mono break-all text-muted-foreground')}
          >
            {model.id}
          </span>
          {(needsInput(values) || taken) && (
            <span className="flex flex-wrap items-center gap-2">
              {needsInput(values) && (
                <StateBadge state="warning">{t('load.needsInput')}</StateBadge>
              )}
              {taken && (
                <StateBadge variant="source">{t('load.inCatalog')}</StateBadge>
              )}
            </span>
          )}
        </div>
        {!mobile && (
          <>
            <Select
              value={values.purpose}
              disabled={form.saving || purposes.length === 1}
              onValueChange={(next) => {
                if (next === 'chat' || next === 'embedding')
                  if (next !== values.purpose) setPurpose(form, next);
              }}
              items={purposes.map((purpose) => ({
                value: purpose,
                label: t(`dialog.${purpose}`),
              }))}
            >
              <SelectTrigger
                className="w-full"
                aria-label={cell(t('dialog.purpose'))}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {purposes.map((purpose) => (
                  <SelectItem key={purpose} value={purpose}>
                    {t(`dialog.${purpose}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {values.purpose === 'chat' ? (
              PRICES.map((field) => (
                <CellInput
                  key={field}
                  form={form}
                  field={field}
                  label={cell(t(`dialog.price.${field}`))}
                  inputMode="decimal"
                />
              ))
            ) : (
              <>
                <CellInput
                  form={form}
                  field="inputUsdPerMTok"
                  label={cell(t('dialog.price.inputUsdPerMTok'))}
                  inputMode="decimal"
                />
                <CellInput
                  form={form}
                  field="dimensions"
                  label={cell(t('dialog.dimensions'))}
                  placeholder={t('dialog.dimensions')}
                  inputMode="numeric"
                />
                <span className="py-2 text-center text-muted-foreground">
                  —
                </span>
                <span className="py-2 text-center text-muted-foreground">
                  —
                </span>
              </>
            )}
          </>
        )}
        <Button
          id={fieldId(model, 'remove')}
          type="button"
          variant="ghost"
          size="icon-sm"
          className="mt-1"
          aria-label={t('load.remove', { model: title })}
          onClick={onRemove}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
      {open && expandable && (
        <div className="grid gap-4 pl-9 md:grid-cols-2 md:pr-9">
          {mobile && (
            <AdminSelectField
              {...form.field('purpose')}
              label={t('dialog.purpose')}
              value={values.purpose}
              options={purposes.map((purpose) => ({
                value: purpose,
                label: t(`dialog.${purpose}`),
              }))}
              onChange={(next) => {
                if (next === 'chat' || next === 'embedding')
                  if (next !== values.purpose) setPurpose(form, next);
              }}
              disabled={form.saving || purposes.length === 1}
            />
          )}
          {values.purpose === 'chat' && <ChatModelFields form={form} />}
          {values.purpose === 'chat' &&
            (mobile ? (
              <ChatPrices form={form} />
            ) : (
              <LongContextPrices form={form} />
            ))}
          {mobile && values.purpose === 'embedding' && (
            <>
              <EmbeddingPrice form={form} />
              <AdminTextField
                {...form.field('dimensions')}
                label={t('dialog.dimensions')}
                value={values.dimensions}
                inputMode="numeric"
                onChange={(value) => form.set('dimensions', value)}
              />
            </>
          )}
        </div>
      )}
    </li>
  );
}

type CellInputProps = {
  form: AdminFormApi<ModelValues>;
  field: 'name' | 'dimensions' | (typeof PRICES)[number];
  /** "{column}: {model}" — the column header names the field (data-table, "Edit row"). */
  label: string;
  inputMode?: 'decimal' | 'numeric';
  placeholder?: string;
};

/** A field of a review row without a label of its own; its error is a caption under it and its description. */
function CellInput({
  form,
  field,
  label,
  inputMode,
  placeholder,
}: CellInputProps) {
  const { id, error } = form.field(field);
  const value =
    field === 'name' || field === 'dimensions'
      ? form.values[field]
      : form.values.prices[field];
  const required = field !== 'name';
  const setPrice = (price: (typeof PRICES)[number], text: string): void => {
    form.set('prices', { ...form.values.prices, [price]: text });
    form.clearError(price);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Input
        id={id}
        value={value}
        aria-label={label}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
        data-required-empty={required && value.trim() === '' ? '' : undefined}
        inputMode={inputMode}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(event) =>
          field === 'name' || field === 'dimensions'
            ? form.set(field, event.target.value)
            : setPrice(field, event.target.value)
        }
      />
      {error !== undefined && (
        <p id={`${id}-error`} className={cn(CAPTION, 'text-destructive')}>
          {error}
        </p>
      )}
    </div>
  );
}

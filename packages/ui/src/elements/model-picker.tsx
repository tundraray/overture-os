'use client';

import {
  BrainIcon,
  ChevronDownIcon,
  CircleXIcon,
  InfoIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import {
  choiceFor,
  depthItems,
  formatModel,
  menuReason,
  modelMenu,
  type MenuModel,
  type MenuProvider,
} from '@overture-os/client';
import {
  ModelReasoningLevelSchema,
  sentReasoningLevel,
  type ModelChoice,
  type MyModels,
  type ReasoningLevel,
} from '@overture-os/contracts';

import { cn, findModels } from '../lib';

import { Button } from './button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuEmpty,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuList,
  DropdownMenuRadioGroup,
  DropdownMenuSearchable,
  DropdownMenuSearchInput,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { MenuCheckItem } from './menu-check-item';
import { MENU_WITH_SUBS, MenuSub, SHORT_MENU_MAX } from './menu-sub';
import { useFoundAnnouncement } from './model-list';
import { Skeleton } from './skeleton';
import { StateBadge } from './state-badge';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './tooltip';

/** The button: ghost, 32 px (40 px under a finger), radius md, 8 px sides, UI text 13 px. */
export const MODEL_BUTTON =
  'h-8 min-w-0 shrink gap-1 rounded-md px-2 text-ui font-normal text-muted-foreground hover:bg-state-hover hover:text-foreground data-popup-open:bg-state-active touch:h-10';

/** The part of the menu a choice was made in: the menu itself, the depth or a provider's submenu by its title. */
type MenuPart = 'menu' | 'depth' | `provider:${string}`;

/** A row being saved: which group and which value. */
type Pending = { group: 'model' | 'level'; value: string } | null;

/** A refusal and the part of the menu whose bottom shows it. */
type Failure = { part: MenuPart; text: string } | null;

export const MODEL_PICKER_SKELETON = <Skeleton className="h-4 w-20" />;

export type ModelListResource = {
  status: 'loading' | 'ready' | 'error';
  data: MyModels | undefined;
  reload: () => void;
};

export function ChatModelMenu({
  list,
  fresh,
  value,
  running,
  trainer,
  open: heldOpen,
  onOpenChange,
  onChoose,
  focusField,
  failureText,
}: {
  list: ModelListResource;
  fresh: boolean;
  value: ModelChoice | null;
  running: boolean;
  trainer: boolean;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  onChoose: (choice: ModelChoice) => void | Promise<void>;
  /** Puts the focus in the message field: after a choice it goes there, after any other close back to the button. */
  focusField: () => void;
  failureText: (error: unknown) => string;
}) {
  const t = useTranslations('chat.composer.model');
  const tErrors = useTranslations('errors');
  const tReasons = useTranslations('admin.models.unavailable');
  const [ownOpen, setOwnOpen] = useState(false);
  const open = heldOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;

  const [query, setQuery] = useState('');
  const [chose, setChose] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const runningId = useId();
  const trainerId = useId();
  const depthHintId = useId();

  const models = list.data?.models;
  const known = models ?? [];
  const startModel = list.data?.startModel ?? null;

  // A new conversation shows its start model on that model's recommended level.
  const current =
    value ??
    (fresh && startModel !== null ? choiceFor(known, startModel, 'off') : null);

  // An open menu stays while its list reads again (its «Retry» shows the loading rows instead).
  if (models === undefined && list.status !== 'error' && !open) {
    return MODEL_PICKER_SKELETON;
  }
  if (!fresh && current === null) return MODEL_PICKER_SKELETON;

  const row = known.find((model) => model.model === current?.model);

  // A model outside the list or one that does not work now is "not working"; a new conversation without a start model
  // reads the same, named «Conversation model». Without the list nothing is known to be down.
  const down =
    models !== undefined && (row === undefined || menuReason(row) !== null);

  const name =
    current === null ? t('label') : (row?.name ?? formatModel(current.model));

  const levels = row?.reasoningLevels ?? [];

  // The level the call goes on, never `off` for a reasoning model.
  const level =
    current === null ? 'off' : sentReasoningLevel(current.reasoning, levels);

  const levelWord = level === 'off' ? null : t(`levelWords.${level}`);

  const accessibleName = t('name', {
    model: name,
    level: levelWord ?? 'none',
    down: down ? 'yes' : 'no',
  });

  const face = (
    <>
      {down && (
        <TriangleAlertIcon className="size-3.5 text-warning" aria-hidden />
      )}
      <ModelFace name={name} level={levelWord} />
    </>
  );

  // «Nothing to choose»: no chevron, no menu; the hint says why.
  if (models?.length === 0) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                aria-disabled
                aria-label={accessibleName}
                className={cn(MODEL_BUTTON, 'cursor-not-allowed opacity-50')}
              />
            }
          >
            {face}
          </TooltipTrigger>
          <TooltipContent side="top">
            {tErrors('noModelsAllowed')}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  const menu = modelMenu(known, current?.model ?? null);

  // The conversation's model the list no longer holds stays first, checked and unavailable.
  const missing =
    current !== null && models !== undefined && row === undefined
      ? current.model
      : null;

  function close(): void {
    setChose(true);
    setOpen(false);
  }

  async function choose(
    choice: ModelChoice,
    next: Pending,
    part: MenuPart,
  ): Promise<void> {
    if (pending !== null) return;

    setFailure(null);
    setPending(next);

    try {
      await onChoose(choice);
      close();
    } catch (error) {
      setFailure({ part, text: failureText(error) });
      list.reload();
    } finally {
      setPending(null);
    }
  }

  const pickModel = (model: string, part: MenuPart): void => {
    if (model === current?.model) {
      close();
      return;
    }

    void choose(
      choiceFor(known, model, current?.reasoning ?? 'off'),
      { group: 'model', value: model },
      part,
    );
  };

  const pickLevel = (value: ReasoningLevel): void => {
    if (current === null) return;
    if (value === level) {
      close();
      return;
    }

    void choose(
      choiceFor(known, current.model, value),
      { group: 'level', value },
      'depth',
    );
  };

  const failureLine = (part: MenuPart) =>
    failure?.part === part && (
      <MenuLine
        role="alert"
        icon={<CircleXIcon className="text-destructive" />}
      >
        {failure.text}
      </MenuLine>
    );

  const blocked = pending !== null;
  const pendingModel = pending?.group === 'model' ? pending.value : null;

  const modelRows = (rows: readonly MenuModel[], part: MenuPart) => (
    <DropdownMenuRadioGroup
      value={current?.model ?? ''}
      onValueChange={(value: string) => pickModel(value, part)}
    >
      {rows.map((entry) => (
        <ModelItem
          key={entry.model.model}
          entry={entry}
          reason={entry.reason === null ? null : tReasons(entry.reason)}
          blocked={blocked}
          pending={pendingModel === entry.model.model}
        />
      ))}
    </DropdownMenuRadioGroup>
  );

  const describedBy = [trainer && trainerId, !fresh && running && runningId]
    .filter(Boolean)
    .join(' ');

  // A short list is read by eye: no search field.
  const searches = known.length > SHORT_MENU_MAX;

  const root = (
    <DropdownMenu
      open={open}
      // A choice made in a submenu would hand the focus back to that submenu's row: the field takes it once all closed.
      onOpenChangeComplete={(next) => {
        if (!next && chose) focusField();
      }}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setChose(false);
        // A reload from the error state would show the skeleton in the button's place; the menu's «Retry» reads it.
        if (next && list.status !== 'error') list.reload();
        if (!next) {
          setFailure(null);
        }
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            aria-label={accessibleName}
            className={MODEL_BUTTON}
          />
        }
      >
        {face}
        <ChevronDownIcon className="size-3" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="end"
        className={cn('w-88 max-w-[calc(100vw-2rem)]', MENU_WITH_SUBS)}
        finalFocus={!chose}
        aria-describedby={describedBy === '' ? undefined : describedBy}
      >
        {models === undefined ? (
          <ListState failed={list.status === 'error'} onRetry={list.reload} />
        ) : (
          <SearchableModels
            query={searches ? query : null}
            found={query.trim() === '' ? null : findModels(menu, query)}
            rows={(entries) => modelRows(entries, 'menu')}
          >
            {missing !== null && (
              <DropdownMenuRadioGroup value={missing}>
                <MenuCheckItem
                  value={missing}
                  disabled
                  pending={false}
                  name={formatModel(missing)}
                  aside={<StateBadge state="off">{t('off')}</StateBadge>}
                />
              </DropdownMenuRadioGroup>
            )}
            {menu.broken !== null && modelRows([menu.broken], 'menu')}
            {menu.recommended.length > 0 && (
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t('recommendedModels')}</DropdownMenuLabel>
                {modelRows(menu.recommended, 'menu')}
              </DropdownMenuGroup>
            )}
            {menu.providers.length > 0 && (
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t('allModels')}</DropdownMenuLabel>
                {menu.providers.map((provider) => {
                  const chosen = provider.models.find(
                    ({ model }) =>
                      model.model === current?.model && !model.main,
                  );

                  return (
                    <MenuSub
                      key={provider.title}
                      title={provider.title}
                      label={
                        chosen === undefined
                          ? undefined
                          : t('providerSelected', {
                              provider: provider.title,
                              model: chosen.model.name,
                            })
                      }
                      className="w-80 max-w-[calc(100vw-2rem)]"
                      trigger={
                        <SubLabel
                          name={provider.title}
                          aside={chosen?.model.name}
                        />
                      }
                    >
                      {modelRows(provider.models, `provider:${provider.title}`)}
                      {failureLine(`provider:${provider.title}`)}
                    </MenuSub>
                  );
                })}
              </DropdownMenuGroup>
            )}
            {levelWord !== null && (
              <>
                <DropdownMenuSeparator />
                <DepthSubmenu level={levelWord} describedBy={depthHintId}>
                  <p
                    id={depthHintId}
                    className="px-2 py-[0.3125rem] text-caption text-muted-foreground"
                  >
                    {t('depthHint')}
                  </p>
                  <DropdownMenuRadioGroup
                    value={level}
                    onValueChange={(value: string) =>
                      pickLevel(ModelReasoningLevelSchema.parse(value))
                    }
                  >
                    {depthItems(levels).map((item) => (
                      <MenuCheckItem
                        key={item.level}
                        value={item.level}
                        disabled={blocked}
                        pending={
                          pending?.group === 'level' &&
                          pending.value === item.level
                        }
                        name={t(`levels.${item.level}`)}
                        label={[
                          t(`levels.${item.level}`),
                          item.recommended && t('recommended'),
                          item.costliest && t('costliest'),
                        ]
                          .filter(Boolean)
                          .join(', ')}
                        aside={
                          <span className="inline-flex items-center gap-1">
                            {item.recommended && (
                              <StateBadge variant="source">
                                {t('recommended')}
                              </StateBadge>
                            )}
                            {item.costliest && (
                              <StateBadge state="warning">
                                {t('costliest')}
                              </StateBadge>
                            )}
                          </span>
                        }
                      />
                    ))}
                  </DropdownMenuRadioGroup>
                  {failureLine('depth')}
                </DepthSubmenu>
              </>
            )}
          </SearchableModels>
        )}
        {trainer && (
          <p
            id={trainerId}
            className="px-2 py-[0.3125rem] text-caption text-muted-foreground"
          >
            {t('trainerHint')}
          </p>
        )}
        {((!fresh && running) || failure?.part === 'menu') && (
          <DropdownMenuSeparator />
        )}
        {!fresh && running && (
          <MenuLine id={runningId} icon={<InfoIcon className="text-info" />}>
            {t('running')}
          </MenuLine>
        )}
        {failureLine('menu')}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return searches ? (
    <DropdownMenuSearchable
      value={query}
      onValueChange={setQuery}
      filter={null}
      autoHighlight
    >
      {root}
    </DropdownMenuSearchable>
  ) : (
    root
  );
}

/** The name and level on the button of a model menu; narrower, the level is only its icon. */
export function ModelFace({
  name,
  level,
}: {
  name: string;
  /** The level in words; null without one. */
  level: string | null;
}) {
  return (
    <>
      <span className="max-w-40 truncate @max-[30rem]:max-w-24">{name}</span>
      {level !== null && (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="@max-[30rem]:hidden">
            ·
          </span>
          <BrainIcon className="size-3.5" aria-hidden />
          <span className="@max-[30rem]:hidden">{level}</span>
        </span>
      )}
    </>
  );
}

/** The item «Depth» with the level now, and its submenu, which opens with the focus on the checked level. */
export function DepthSubmenu({
  level,
  describedBy,
  children,
}: {
  level: string;
  describedBy?: string;
  /** The levels, a `DropdownMenuRadioGroup`, with the lines around them. */
  children: ReactNode;
}) {
  const t = useTranslations('chat.composer.model');
  return (
    <MenuSub
      title={t('depth')}
      label={t('depthItem', { depth: level })}
      ref={focusCheckedLevel}
      className="w-80 max-w-[calc(100vw-2rem)]"
      aria-describedby={describedBy}
      trigger={<SubLabel name={t('depth')} aside={level} />}
    >
      {children}
    </MenuSub>
  );
}

/** The menu before its models are read: their places, or the failure with «Retry». */
function ListState({
  failed,
  onRetry,
}: {
  failed: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('common.modelList');
  if (!failed) {
    return (
      <div className="flex flex-col gap-1 p-1">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </div>
    );
  }

  return (
    <>
      <p className="px-2 py-[0.3125rem] text-caption text-destructive">
        {t('loadFailed')}
      </p>
      <DropdownMenuItem closeOnClick={false} onClick={onRetry}>
        {t('retry')}
      </DropdownMenuItem>
    </>
  );
}

/** The menu's parts under its search; while a query is typed, the models found among all of them stand instead. */
function SearchableModels({
  query,
  found,
  rows,
  children,
}: {
  /** `null` — the menu is short and has no search. */
  query: string | null;
  /** `null` — nothing is typed. */
  found: MenuProvider[] | null;
  rows: (models: readonly MenuModel[]) => ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations('common.modelList');

  useFoundAnnouncement(
    query ?? '',
    (found ?? []).reduce((sum, provider) => sum + provider.models.length, 0),
  );

  if (query === null) return children;

  return (
    <>
      <DropdownMenuSearchInput label={t('find')} />
      <DropdownMenuEmpty>{t('nothing')}</DropdownMenuEmpty>
      <DropdownMenuList>
        {found === null
          ? children
          : found.map((provider) => (
              <DropdownMenuGroup key={provider.title}>
                <DropdownMenuLabel>{provider.title}</DropdownMenuLabel>
                {rows(provider.models)}
              </DropdownMenuGroup>
            ))}
      </DropdownMenuList>
    </>
  );
}

/** The text of a row that opens a submenu: its name and what is chosen inside. */
function SubLabel({ name, aside }: { name: string; aside?: string }) {
  return (
    <>
      <span className="flex-1">{name}</span>
      {aside !== undefined && (
        <span className="max-w-40 truncate text-caption text-muted-foreground">
          {aside}
        </span>
      )}
    </>
  );
}

/** A model of the menu: name and description; unavailable with its reason. */
function ModelItem({
  entry,
  reason,
  blocked,
  pending,
}: {
  entry: MenuModel;
  reason: string | null;
  blocked: boolean;
  pending: boolean;
}) {
  const t = useTranslations('chat.composer.model');
  const { model } = entry;
  return (
    <MenuCheckItem
      value={model.model}
      disabled={blocked || reason !== null}
      pending={pending}
      name={model.name}
      description={reason === null ? model.description : null}
      label={
        reason === null
          ? undefined
          : t('unavailableItem', { name: model.name, reason })
      }
      aside={
        reason === null ? undefined : (
          <StateBadge state="off">{reason}</StateBadge>
        )
      }
    />
  );
}

/**
 * The «Depth» submenu opens with the focus on its checked level; the frame lets
 * the menu finish its own opening focus first.
 */
function focusCheckedLevel(popup: HTMLDivElement | null): void {
  if (popup === null) return;

  requestAnimationFrame(() =>
    popup.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(),
  );
}

/** Lines 10 and 11 of the menu: an icon 14 px and a Caption; not focusable. */
function MenuLine({
  id,
  role,
  icon,
  children,
}: {
  id?: string;
  role?: 'alert';
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      role={role}
      className="flex items-start gap-2 px-2 py-[0.3125rem] text-caption text-foreground [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {icon}
      <span>{children}</span>
    </p>
  );
}

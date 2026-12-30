'use client';

import { useId, useState, type ReactNode } from 'react';
import {
  ArrowLeftIcon,
  BrainIcon,
  ChevronDownIcon,
  CircleXIcon,
  InfoIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useTranslations } from 'use-intl';
import {
  ModelReasoningLevelSchema,
  sentReasoningLevel,
  type ModelChoice,
  type MyModels,
  type ReasoningLevel,
} from '@overture-os/contracts';

import {
  choiceFor,
  depthItems,
  formatModel,
  menuReason,
  modelMenu,
  type MenuModel,
} from '@overture-os/client';
import { Button } from './button';
import { cn } from './utils';
import { MenuCheckItem, ModelMenuList } from './model-list';
import type { ModelListRow } from './model-list-view';
import { StateBadge } from './state-badge';
import { Skeleton } from './skeleton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './tooltip';
/** The button: ghost, 32 px (40 px under a finger), radius md, 8 px sides, UI text 13 px (model-picker.md, item 1). */
export const MODEL_BUTTON =
  'h-8 min-w-0 shrink gap-1 rounded-md px-2 text-ui font-normal text-muted-foreground hover:bg-state-hover hover:text-foreground data-popup-open:bg-state-active touch:h-10';

/** The part of the menu a choice was made in: the menu itself or one of its submenus (model-picker.md, item 11). */
type MenuPart = 'menu' | 'depth' | 'others';

/** A row being saved: which group and which value (model-picker.md, «Сохраняем»). */
type Pending = { group: 'model' | 'level'; value: string } | null;

/** A refusal and the part of the menu whose bottom shows it (model-picker.md, item 11). */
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
  failureText: (error: unknown) => string;
}) {
  const t = useTranslations('chat.composer.model');
  const tErrors = useTranslations('errors');
  const tReasons = useTranslations('admin.models.unavailable');
  const [ownOpen, setOwnOpen] = useState(false);
  const open = heldOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const [submenu, setSubmenu] = useState<Exclude<MenuPart, 'menu'> | null>(
    null,
  );
  const [pending, setPending] = useState<Pending>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const runningId = useId();
  const trainerId = useId();
  const depthHintId = useId();

  const models = list.data?.models;
  const known = models ?? [];
  const startModel = list.data?.startModel ?? null;
  // A new conversation shows its start model on that model's recommended level (model-catalogue KD-2).
  const current =
    value ??
    (fresh && startModel !== null ? choiceFor(known, startModel, 'off') : null);

  // An open menu stays while its list reads again (its «Retry» shows the loading rows instead).
  if (models === undefined && list.status !== 'error' && !open)
    return MODEL_PICKER_SKELETON;
  if (!fresh && current === null) return MODEL_PICKER_SKELETON;

  const row = known.find((model) => model.model === current?.model);
  // A model outside the list or one that does not work now is "not working"; a new conversation without a start model
  // reads the same, named «Conversation model» (KD-1). Without the list nothing is known to be down.
  const down =
    models !== undefined && (row === undefined || menuReason(row) !== null);
  const name =
    current === null ? t('label') : (row?.name ?? formatModel(current.model));
  const levels = row?.reasoningLevels ?? [];
  // The level the call goes on, never `off` for a reasoning model (model-catalogue KD-2, «Глубины беседы нет у модели»).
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

  // «Nothing to choose»: no chevron, no menu; the hint says why (MC-2).
  if (models !== undefined && models.length === 0)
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

  const menu = modelMenu(known, current?.model ?? null);
  const listOnTop = menu.main.length === 0;
  // The conversation's model the list no longer holds stays first, checked and unavailable (model-picker.md, item 7).
  const missing =
    current !== null && models !== undefined && row === undefined
      ? current.model
      : null;
  const listRows: ModelListRow[] = menu.others.map((entry) => ({
    model: entry.model.model,
    name: entry.model.name,
    detail: null,
    unavailable: entry.reason === null ? null : tReasons(entry.reason),
  }));
  if (listOnTop && missing !== null)
    listRows.push({
      model: missing,
      name: formatModel(missing),
      detail: null,
      unavailable: t('off'),
    });
  const inOthers = !listOnTop
    ? menu.others.find((entry) => entry.model.model === current?.model)
    : undefined;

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
    } catch (error) {
      setFailure({ part, text: failureText(error) });
      list.reload();
    } finally {
      setPending(null);
    }
  }

  const pickModel = (model: string, part: MenuPart): void => {
    if (model === current?.model) return;
    void choose(
      choiceFor(known, model, current?.reasoning ?? 'off'),
      { group: 'model', value: model },
      part,
    );
  };
  const pickLevel = (value: ReasoningLevel): void => {
    if (current === null || value === level) return;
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
  const modelList = (part: MenuPart) => (
    <ModelMenuList
      rows={listRows}
      selected={current?.model ?? null}
      onSelect={(model) => pickModel(model, part)}
      state={
        models !== undefined
          ? 'ready'
          : list.status === 'error'
            ? 'error'
            : 'loading'
      }
      onRetry={list.reload}
      pending={pendingModel}
      busy={blocked}
    />
  );
  const submenuProps = (part: Exclude<MenuPart, 'menu'>) => ({
    open: submenu === part,
    onOpenChange: (next: boolean) => setSubmenu(next ? part : null),
  });

  const describedBy = [trainer && trainerId, !fresh && running && runningId]
    .filter(Boolean)
    .join(' ');

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // A reload from the error state would show the skeleton in the button's place; the menu's «Retry» reads it.
        if (next && list.status !== 'error') list.reload();
        if (!next) {
          setFailure(null);
          setSubmenu(null);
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
        // Below 768 px a submenu takes the sheet's place: the menu's own sheet hides while one is open (KD-2).
        className="w-80 max-w-[calc(100vw-2rem)] max-md:has-data-popup-open:invisible"
        aria-describedby={describedBy === '' ? undefined : describedBy}
      >
        {listOnTop ? (
          modelList('menu')
        ) : (
          <DropdownMenuRadioGroup
            value={current?.model ?? ''}
            onValueChange={(value: string) => pickModel(value, 'menu')}
          >
            {missing !== null && (
              <MenuCheckItem
                value={missing}
                disabled
                pending={false}
                name={formatModel(missing)}
                aside={<StateBadge state="off">{t('off')}</StateBadge>}
              />
            )}
            {menu.main.map((entry) => (
              <MainModelItem
                key={entry.model.model}
                entry={entry}
                reason={entry.reason === null ? null : tReasons(entry.reason)}
                blocked={blocked}
                pending={pendingModel === entry.model.model}
              />
            ))}
          </DropdownMenuRadioGroup>
        )}
        {levelWord !== null && (
          <>
            <DropdownMenuSeparator />
            <DepthSubmenu
              {...submenuProps('depth')}
              level={levelWord}
              describedBy={depthHintId}
            >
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
                      pending?.group === 'level' && pending.value === item.level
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
        {!listOnTop && listRows.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub {...submenuProps('others')}>
              <DropdownMenuSubTrigger
                aria-label={
                  inOthers === undefined
                    ? t('more')
                    : t('moreSelected', { model: inOthers.model.name })
                }
              >
                <span className="flex-1">{t('more')}</span>
                {inOthers !== undefined && (
                  <span className="max-w-30 truncate text-caption text-muted-foreground">
                    {inOthers.model.name}
                  </span>
                )}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-72" aria-label={t('more')}>
                <BackRow title={t('more')} onBack={() => setSubmenu(null)} />
                {modelList('others')}
                {failureLine('others')}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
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
  open,
  onOpenChange,
  describedBy,
  children,
}: {
  level: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  describedBy?: string;
  /** The levels, a `DropdownMenuRadioGroup`, with the lines around them. */
  children: ReactNode;
}) {
  const t = useTranslations('chat.composer.model');
  return (
    <DropdownMenuSub open={open} onOpenChange={onOpenChange}>
      <DropdownMenuSubTrigger aria-label={t('depthItem', { depth: level })}>
        <span className="flex-1">{t('depth')}</span>
        <span className="max-w-40 truncate text-caption text-muted-foreground">
          {level}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        ref={focusCheckedLevel}
        className="w-72"
        aria-label={t('depth')}
        aria-describedby={describedBy}
      >
        <BackRow title={t('depth')} onBack={() => onOpenChange(false)} />
        {children}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** A main model (model-picker.md, items 6 and 7): name and description; unavailable with its reason. */
function MainModelItem({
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
      description={model.description}
      label={
        reason === null
          ? undefined
          : t('unavailableItem', { name: model.name, reason })
      }
      aside={reason !== null && <StateBadge state="off">{reason}</StateBadge>}
    />
  );
}

/**
 * The first row of a submenu's sheet below 768 px: back to the menu, with the item's name (model-picker.md, Variants &
 * Sizes). Wider, the submenu stands beside its item and the row is gone.
 */
function BackRow({ title, onBack }: { title: string; onBack: () => void }) {
  const t = useTranslations('chat.composer.model');
  return (
    <div className="hidden h-10 items-center gap-1 px-1 text-ui text-foreground max-md:flex">
      <button
        type="button"
        aria-label={t('back')}
        className="flex size-8 items-center justify-center rounded-md hover:bg-state-hover focus-inset"
        onClick={onBack}
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
      </button>
      <span className="min-w-0 truncate font-medium">{title}</span>
    </div>
  );
}

/**
 * The «Depth» submenu opens with the focus on its checked level (model-picker.md, «Подменю открыто»); the frame lets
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

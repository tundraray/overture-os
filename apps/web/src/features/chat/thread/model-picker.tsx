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
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  ModelReasoningLevelSchema,
  sentReasoningLevel,
  type ModelChoice,
  type ReasoningLevel,
} from '@overture-os/contracts';
import { cn } from '@/lib/utils';

import { MenuCheckItem, ModelList } from '@/components/model-list';
import type { ModelListRow } from '@/components/model-list-view';
import { StateBadge } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { accessApi } from '@/features/account/access-api';
import { modelChoiceFailureText } from '@/features/account/access-texts';
import { NEW_THREAD_TARGET, type SeedTarget } from '@/lib/shell/composer-seed';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { isBusy } from '@/features/chat/feed/to-feed';
import {
  choiceFor,
  depthItems,
  menuReason,
  modelMenu,
  pickerPlace,
  type MenuModel,
} from '@/features/chat/model-choice';
import { useShellServices } from '@/lib/shell/shell-services';
import { useResource } from '@/hooks/use-resource';
import { formatModel } from '@/lib/agent-format';

/** The button: ghost, 32 px (40 px under a finger), radius md, 8 px sides, UI text 13 px (model-picker.md, item 1). */
const BUTTON =
  'h-8 min-w-0 shrink gap-1 rounded-md px-2 text-ui font-normal text-muted-foreground hover:bg-state-hover hover:text-foreground data-popup-open:bg-state-active touch:h-10';

/** The part of the menu a choice was made in: the menu itself or one of its submenus (model-picker.md, item 11). */
type MenuPart = 'menu' | 'depth' | 'others';

/** A row being saved: which group and which value (model-picker.md, «Сохраняем»). */
type Pending = { group: 'model' | 'level'; value: string } | null;

/** A refusal and the part of the menu whose bottom shows it (model-picker.md, item 11). */
type Failure = { part: MenuPart; text: string } | null;

const SKELETON = <Skeleton className="h-4 w-20" />;

/**
 * TC-01: the conversation's model and reasoning level in the composer's action row, and the menu that changes them
 * (turn-context KD-1, model-picker.md). A started conversation shows only what its view says and saves each choice at
 * once through the feed store; a new one holds the choice in `composerSeed` until its first message takes it. A
 * started conversation's button stands only where the user writes, its skeleton only while the view is unread
 * (trainer-continue KD-4).
 */
export function ModelPicker(props: MenuProps) {
  const place = useFeedSelector(pickerPlace, pickerPlace(null));
  if (props.target !== NEW_THREAD_TARGET && place !== 'button')
    return place === 'skeleton' ? SKELETON : null;
  return <ModelMenu {...props} />;
}

/** The menu opens from its button, or from outside — «Choose another model» of the quota line (EL-05) — when held there. */
type MenuProps = {
  target: SeedTarget;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

function ModelMenu({ target, open: heldOpen, onOpenChange }: MenuProps) {
  const t = useTranslations('chat.composer.model');
  const tErrors = useTranslations('errors');
  const tReasons = useTranslations('admin.models.unavailable');
  const fresh = target === NEW_THREAD_TARGET;
  const feed = useFeed();
  const { composerSeed } = useShellServices();
  const chat = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.chat : null),
    null,
  );
  const running = useFeedSelector((state) => isBusy(state.view), false);
  // The variant «Trainer's conversation» (trainer-continue KD-4): the root of a training tree.
  const trainer = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' && state.view.training?.isRoot === true,
    false,
  );
  const seeded = useStore(
    composerSeed,
    (state) => state.choices.get(target) ?? null,
  );
  // read-on-open: read when the composer appears and again on each opening of the menu (KD-1).
  const list = useResource(accessApi.models, 'access-models', 'chat');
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
  const current: ModelChoice | null = fresh
    ? (seeded ??
      (startModel === null ? null : choiceFor(known, startModel, 'off')))
    : chat === null
      ? null
      : { model: chat.model, reasoning: chat.reasoning };

  // An open menu stays while its list reads again (its «Retry» shows the loading rows instead).
  if (models === undefined && list.status !== 'error' && !open) return SKELETON;
  if (!fresh && current === null) return SKELETON;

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
      <span className="max-w-40 truncate @max-[30rem]:max-w-24">{name}</span>
      {levelWord !== null && (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="@max-[30rem]:hidden">
            ·
          </span>
          <BrainIcon className="size-3.5" aria-hidden />
          <span className="@max-[30rem]:hidden">{levelWord}</span>
        </span>
      )}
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
                className={cn(BUTTON, 'cursor-not-allowed opacity-50')}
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
    if (fresh) {
      composerSeed.choose(target, choice);
      return;
    }
    if (feed === null) return;
    setPending(next);
    try {
      await feed.chooseModel(choice);
    } catch (error) {
      // Logged by the store's command; the menu shows the refusal and the list as it is now (TC-01).
      setFailure({ part, text: modelChoiceFailureText(tErrors, error) });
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
    <ModelList
      variant="menu"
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
            className={BUTTON}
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
            <DropdownMenuSub {...submenuProps('depth')}>
              <DropdownMenuSubTrigger
                aria-label={t('depthItem', { depth: levelWord })}
              >
                <span className="flex-1">{t('depth')}</span>
                <span className="text-caption text-muted-foreground">
                  {levelWord}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                ref={focusCheckedLevel}
                className="w-72"
                aria-label={t('depth')}
                aria-describedby={depthHintId}
              >
                <BackRow title={t('depth')} onBack={() => setSubmenu(null)} />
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
              </DropdownMenuSubContent>
            </DropdownMenuSub>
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

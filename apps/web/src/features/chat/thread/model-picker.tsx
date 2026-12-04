'use client';

import { useId, useState, type ReactNode } from 'react';
import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import {
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleXIcon,
  InfoIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  modelProvider,
  ReasoningLevelSchema,
  type ModelChoice,
  type MyModel,
  type ReasoningLevel,
} from '@overture-os/contracts';
import { cn } from 'cn';

import { StateBadge } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import {
  DROPDOWN_MENU_ROW,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { accessApi } from '@/features/admin/access-api';
import { modelChoiceFailureText } from '@/features/admin/access-texts';
import {
  NEW_THREAD_TARGET,
  type SeedTarget,
} from '@/features/chat/composer-seed';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { canInterrupt } from '@/features/chat/feed/to-feed';
import {
  choiceFor,
  isWorking,
  menuRows,
  pickerPlace,
} from '@/features/chat/model-choice';
import { useShellServices } from '@/features/shell/shell-actions';
import { useResource } from '@/hooks/use-resource';
import { formatModel } from '@/lib/agent-format';

/** The button: ghost, 32 px (40 px under a finger), radius md, 8 px sides, UI text 13 px (model-picker.md, item 1). */
const BUTTON =
  'h-8 gap-1 rounded-md px-2 text-sm font-normal text-muted-foreground hover:bg-state-hover hover:text-foreground data-popup-open:bg-state-active touch:h-10';

/** A row being saved: which group and which value (model-picker.md, «Saving»). */
type Pending = { group: 'model' | 'level'; value: string } | null;

const SKELETON = <Skeleton className="h-4 w-20" />;

/**
 * TC-01: the conversation's model and reasoning level in the composer's action row, and the menu that changes them
 * (turn-context KD-1, model-picker.md). A started conversation shows only what its view says and saves each choice at
 * once through the feed store; a new one holds the choice in `composerSeed` until its first message takes it. A
 * started conversation's button stands only where the employee writes, its skeleton only while the view is unread
 * (trainer-continue KD-4).
 */
export function ModelPicker({ target }: { target: SeedTarget }) {
  const place = useFeedSelector(pickerPlace, pickerPlace(null));
  if (target !== NEW_THREAD_TARGET && place !== 'button')
    return place === 'skeleton' ? SKELETON : null;
  return <ModelMenu target={target} />;
}

function ModelMenu({ target }: { target: SeedTarget }) {
  const t = useTranslations('chat.composer.model');
  const tErrors = useTranslations('errors');
  const fresh = target === NEW_THREAD_TARGET;
  const feed = useFeed();
  const { composerSeed } = useShellServices();
  const chat = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.chat : null),
    null,
  );
  const running = useFeedSelector((state) => canInterrupt(state.view), false);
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
  const [pending, setPending] = useState<Pending>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const hintId = useId();
  const runningId = useId();
  const trainerId = useId();

  const models = list.data?.models;
  const current: ModelChoice | null = fresh
    ? (seeded ??
      (list.data?.startModel == null
        ? null
        : { model: list.data.startModel, reasoning: 'off' }))
    : chat === null
      ? null
      : { model: chat.model, reasoning: chat.reasoning };

  if (models === undefined && list.status !== 'error') return SKELETON;
  if (!fresh && current === null) return SKELETON;

  const known = models ?? [];
  const row = known.find((model) => model.model === current?.model);
  // A model outside the list or one that does not work now is "not working"; a new conversation without a start model
  // reads the same, named «Conversation model» (KD-1). Without the list nothing is known to be down.
  const down = models !== undefined && (row === undefined || !isWorking(row));
  const name =
    current === null ? t('label') : (row?.name ?? formatModel(current.model));
  const level = current?.reasoning ?? 'off';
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

  const reasons = row?.reasoning === true;
  const rows: MyModel[] = menuRows(known, current?.model ?? null);
  // The conversation's model the list no longer holds stays first, checked and unavailable (model-picker.md, item 8).
  const missing =
    current !== null && models !== undefined && row === undefined
      ? current.model
      : null;

  async function choose(choice: ModelChoice, next: Pending): Promise<void> {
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
      setFailure(modelChoiceFailureText(tErrors, error));
      list.reload();
    } finally {
      setPending(null);
    }
  }

  const pickModel = (model: string): void => {
    if (model === current?.model) return;
    void choose(choiceFor(known, model, level), {
      group: 'model',
      value: model,
    });
  };
  const pickLevel = (value: ReasoningLevel): void => {
    if (current === null || value === level) return;
    void choose(choiceFor(known, current.model, value), {
      group: 'level',
      value,
    });
  };

  const describedBy = [
    reasons && hintId,
    trainer && trainerId,
    !fresh && running && runningId,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        // A reload from the error state shows the skeleton in the button's place and would unmount the open menu.
        if (open && list.status !== 'error') list.reload();
        else setFailure(null);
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
        className="w-72 max-w-[calc(100vw-2rem)]"
        aria-describedby={describedBy === '' ? undefined : describedBy}
      >
        <DropdownMenuRadioGroup
          value={current?.model ?? ''}
          onValueChange={(value: string) => pickModel(value)}
        >
          <DropdownMenuLabel>{t('label')}</DropdownMenuLabel>
          {missing !== null && (
            <PickerItem
              value={missing}
              disabled
              pending={false}
              name={formatModel(missing)}
              aside={<StateBadge state="off">{t('off')}</StateBadge>}
            />
          )}
          {rows.map((model) => (
            <ModelItem
              key={model.model}
              model={model}
              blocked={pending !== null}
              pending={
                pending?.group === 'model' && pending.value === model.model
              }
            />
          ))}
        </DropdownMenuRadioGroup>
        {reasons && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={level}
              onValueChange={(value: string) =>
                pickLevel(ReasoningLevelSchema.parse(value))
              }
            >
              <DropdownMenuLabel>{t('reasoning')}</DropdownMenuLabel>
              {ReasoningLevelSchema.options.map((option) => (
                <PickerItem
                  key={option}
                  value={option}
                  disabled={pending !== null}
                  pending={
                    pending?.group === 'level' && pending.value === option
                  }
                  name={t(`levels.${option}`)}
                />
              ))}
            </DropdownMenuRadioGroup>
            <p
              id={hintId}
              className="px-2 py-[0.3125rem] text-xs text-muted-foreground"
            >
              {t('hint')}
            </p>
          </>
        )}
        {trainer && (
          <p
            id={trainerId}
            className="px-2 py-[0.3125rem] text-xs text-muted-foreground"
          >
            {t('trainerHint')}
          </p>
        )}
        {((!fresh && running) || failure !== null) && <DropdownMenuSeparator />}
        {!fresh && running && (
          <MenuLine id={runningId} icon={<InfoIcon className="text-info" />}>
            {t('running')}
          </MenuLine>
        )}
        {failure !== null && (
          <MenuLine
            role="alert"
            icon={<CircleXIcon className="text-destructive" />}
          >
            {failure}
          </MenuLine>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A model row: name and provider, or — while the model does not work — unavailable with «Off» and its reason. */
function ModelItem({
  model,
  blocked,
  pending,
}: {
  model: MyModel;
  blocked: boolean;
  pending: boolean;
}) {
  const t = useTranslations('chat.composer.model');
  const tReasons = useTranslations('admin.models.unavailable');
  if (isWorking(model))
    return (
      <PickerItem
        value={model.model}
        disabled={blocked}
        pending={pending}
        name={model.name}
        aside={
          <span className="text-xs text-muted-foreground">
            {modelProvider(model.model)}
          </span>
        }
      />
    );
  const reason =
    model.unavailableReason === null
      ? t('quota')
      : tReasons(model.unavailableReason);
  return (
    <PickerItem
      value={model.model}
      disabled
      pending={false}
      name={model.name}
      label={t('unavailableItem', { name: model.name, reason })}
      aside={
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <StateBadge state="off">{t('off')}</StateBadge>
          {reason}
        </span>
      }
    />
  );
}

/**
 * The picker's radio row on the menu primitives: the check (or the saving spinner) on the left, the name, and what
 * stands on the right (model-picker.md, items 7 and 8). The menu stays open after a choice.
 */
function PickerItem({
  value,
  disabled,
  pending,
  name,
  label,
  aside,
}: {
  value: string;
  disabled: boolean;
  pending: boolean;
  name: string;
  label?: string;
  aside?: ReactNode;
}) {
  return (
    <MenuPrimitive.RadioItem
      value={value}
      disabled={disabled}
      closeOnClick={false}
      aria-label={label}
      className={cn(
        DROPDOWN_MENU_ROW,
        'pl-7',
        disabled && 'text-muted-foreground',
      )}
    >
      <span className="pointer-events-none absolute left-2 flex items-center justify-center">
        {pending ? (
          <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <MenuPrimitive.RadioItemIndicator>
            <CheckIcon className="size-3.5" />
          </MenuPrimitive.RadioItemIndicator>
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {aside}
    </MenuPrimitive.RadioItem>
  );
}

/** Lines 11 and 12 of the menu: an icon 14 px and a Caption; not focusable. */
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
      className="flex items-start gap-2 px-2 py-[0.3125rem] text-xs text-foreground [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {icon}
      <span>{children}</span>
    </p>
  );
}

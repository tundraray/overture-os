'use client';

import { Combobox } from '@base-ui/react/combobox';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import {
  ArrowLeftIcon,
  CheckIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  SearchIcon,
} from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { SearchState } from '@overture-os/client';
import type { ConversationMatch } from '@overture-os/contracts';

import { DIALOG_OVERLAY, DialogPopup } from '../../../dialog';
import { foldForMatch } from '../../../fold-for-match';
import { KeyPlate } from '../../../key-plate';
import { matchShortcut } from '../../../keyboard-shortcuts';
import { plainLine } from '../../../plain-line';
import { useMatchText } from '../../../search-result';
import { ShortcutKeys, useSpokenShortcut } from '../../../shortcut-help';
import { useNow } from '../../../use-now';
import { cn } from '../../../utils';

import {
  commandIcon,
  commandKey,
  commandShortcut,
  type PaletteCommand,
  type PaletteGroup,
} from './palette-commands';

const POPUP =
  'fixed top-24 left-1/2 z-50 flex max-h-[60dvh] w-[560px] max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg duration-(--duration-normal) ease-out data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none max-md:top-4';

const ROW =
  'flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-ui text-foreground outline-hidden select-none data-highlighted:bg-state-active max-md:h-10 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-subtle-foreground';

const GROUP_LABEL =
  'flex h-7 items-center px-2 text-caption font-medium text-muted-foreground';

/** The second step of a command; a section step carries the conversation it places. */
export type PaletteStep =
  { kind: 'move' | 'section-name'; threadId: string } | { kind: 'rename' };

/** A row of the palette's list: what choosing it does. */
export type PaletteChoice =
  | { kind: 'command'; command: PaletteCommand }
  | { kind: 'match'; match: ConversationMatch; position: number }
  | { kind: 'retry' }
  | { kind: 'section'; threadId: string; sectionId: string }
  | { kind: 'new-section'; threadId: string }
  | { kind: 'remove-from-section'; threadId: string }
  | { kind: 'save' };

export function PaletteDialog({
  open,
  close,
  back,
  children,
}: {
  open: boolean;
  close: () => void;
  back?: () => void;
  children: (run: (action: () => void) => void) => ReactNode;
}) {
  const t = useTranslations('shell.palette');
  const pending = useRef<(() => void) | null>(null);

  const run = (action: () => void) => {
    pending.current = action;
    close();
  };

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        // Esc on a second step goes back to the first (command-palette.md, Accessibility).
        if (details.reason === 'escape-key' && back !== undefined) {
          back();
          return;
        }

        close();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen) return;

        const action = pending.current;
        pending.current = null;
        action?.();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className={DIALOG_OVERLAY} />
        <DialogPopup
          aria-label={t('title')}
          className={POPUP}
          onKeyDown={(event) => {
            // Ctrl/⌘+K is the window's own key to close it; the shell's handler leaves it while it is open.
            if (matchShortcut(event.nativeEvent) !== 'palette') return;

            event.preventDefault();
            close();
          }}
        >
          {children(run)}
        </DialogPopup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function PaletteList({
  shown,
  searching,
  search,
  step,
  stepText,
  inputValue,
  onInputValue,
  goBack,
  nameError,
  sections,
  sectionId,
  nameOf,
  choose,
}: {
  shown: readonly PaletteGroup[];
  searching: boolean;
  search: SearchState;
  step: PaletteStep | null;
  stepText: string;
  inputValue: string;
  onInputValue: (value: string) => void;
  goBack: () => void;
  nameError: boolean;
  sections: readonly { id: string; name: string }[];
  sectionId: string | null;
  nameOf: (command: PaletteCommand) => string;
  choose: (option: PaletteChoice) => void;
}) {
  const t = useTranslations('shell');

  const now = useNow(),
    spoken = useSpokenShortcut(),
    inputRef = useRef<HTMLInputElement>(null);

  // The first row is chosen on opening and on each step (command-palette.md, States); `Combobox` highlights it only
  // after typing, so the field gets the ↓ it would get from the keyboard — once per step: a second ↓ (the effect run
  // again, as Strict Mode does) would move to the second row. A name step opens with its text selected.
  const highlightedStep = useRef<PaletteStep | null | undefined>(undefined);

  useEffect(() => {
    const input = inputRef.current;
    if (input === null || highlightedStep.current === step) return;

    highlightedStep.current = step;

    input.dispatchEvent(
      new globalThis.KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
      }),
    );

    if (step?.kind === 'rename' || step?.kind === 'section-name') {
      input.select();
    }
  }, [step]);

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (
      event.key === 'Backspace' &&
      step !== null &&
      event.currentTarget.value === ''
    ) {
      event.preventDefault();
      goBack();
    }
  };

  const placeholder =
    step === null
      ? t('palette.placeholder')
      : step.kind === 'move'
        ? t('palette.steps.findSection')
        : step.kind === 'section-name'
          ? t('palette.steps.sectionName')
          : t('palette.steps.conversationName');

  const stepTitle =
    step?.kind === 'move'
      ? t('palette.commands.move')
      : step?.kind === 'section-name'
        ? t('palette.steps.newSection')
        : step?.kind === 'rename'
          ? t('palette.commands.rename')
          : null;

  const list = (): ReactNode => {
    if (step?.kind === 'move') {
      const { threadId } = step;
      const folded = foldForMatch(stepText.trim());

      const matching = sections.filter((section) =>
        foldForMatch(section.name).includes(folded),
      );

      return (
        <>
          {matching.map((section) => (
            <Combobox.Item
              key={section.id}
              value={{ kind: 'section', threadId, sectionId: section.id }}
              className={ROW}
            >
              <span className="min-w-0 flex-1 truncate">{section.name}</span>
              {section.id === sectionId && (
                <CheckIcon aria-hidden className="size-4 text-foreground" />
              )}
            </Combobox.Item>
          ))}
          <Combobox.Item
            value={{ kind: 'new-section', threadId }}
            className={ROW}
          >
            <FolderPlusIcon aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {t('palette.steps.newSection')}
            </span>
          </Combobox.Item>
          {sectionId !== null && (
            <Combobox.Item
              value={{ kind: 'remove-from-section', threadId }}
              className={ROW}
            >
              <FolderMinusIcon aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                {t('palette.steps.removeFromSection')}
              </span>
            </Combobox.Item>
          )}
        </>
      );
    }
    if (step !== null) {
      return (
        <Combobox.Item value={{ kind: 'save' }} className={ROW}>
          <CheckIcon aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            {t(
              step.kind === 'rename'
                ? 'palette.steps.saveName'
                : 'palette.steps.createSection',
            )}
          </span>
        </Combobox.Item>
      );
    }

    const nothing =
      shown.length === 0 &&
      (!searching ||
        (search.status === 'ready' && search.matches.length === 0));

    if (nothing) {
      return (
        <p className="flex h-16 items-center justify-center text-caption text-muted-foreground">
          {t('palette.nothingFound')}
        </p>
      );
    }

    return (
      <>
        {shown.map((group) => (
          <Combobox.Group key={group.id}>
            <Combobox.GroupLabel className={GROUP_LABEL}>
              {t(`palette.groups.${group.id}`)}
            </Combobox.GroupLabel>
            {group.commands.map((command) => {
              const Icon = commandIcon(command);
              const name = nameOf(command);
              const shortcut = commandShortcut(command);
              return (
                <Combobox.Item
                  key={commandKey(command)}
                  value={{ kind: 'command', command }}
                  aria-label={
                    shortcut === null
                      ? name
                      : t('palette.commandName', {
                          name,
                          shortcut: spoken(shortcut),
                        })
                  }
                  className={ROW}
                >
                  <Icon aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {shortcut !== null && <ShortcutKeys shortcut={shortcut} />}
                </Combobox.Item>
              );
            })}
          </Combobox.Group>
        ))}
        {searching && (
          <Combobox.Group>
            <Combobox.GroupLabel className={GROUP_LABEL}>
              {t('palette.groups.conversations')}
            </Combobox.GroupLabel>
            {search.status === 'failed' ? (
              <>
                <p className="flex h-8 items-center px-2 text-caption text-muted-foreground">
                  {t('palette.searchFailed')}
                </p>
                <Combobox.Item value={{ kind: 'retry' }} className={ROW}>
                  <span className="min-w-0 flex-1 truncate">
                    {t('palette.retry')}
                  </span>
                </Combobox.Item>
              </>
            ) : search.matches.length === 0 ? (
              search.status === 'loading' && (
                <p className="flex h-8 items-center px-2 text-caption text-muted-foreground">
                  {t('palette.searching')}
                </p>
              )
            ) : (
              search.matches.map((match, index) => (
                <PaletteMatch
                  key={`${match.threadId}:${match.place}:${match.seq ?? match.callId ?? ''}:${match.agent?.agentId ?? ''}`}
                  match={match}
                  position={index + 1}
                  now={now}
                />
              ))
            )}
          </Combobox.Group>
        )}
      </>
    );
  };

  return (
    <Combobox.Root
      inline
      open
      value={null}
      onValueChange={(option: PaletteChoice | null) => {
        if (option !== null) choose(option);
      }}
      inputValue={inputValue}
      onInputValueChange={(value, details) => {
        // Choosing a row would put its label in the field; only typing changes it.
        if (
          details.reason === 'input-change' ||
          details.reason === 'input-clear'
        ) {
          onInputValue(value);
        }
      }}
      filter={null}
      autoHighlight
      itemToStringLabel={() => ''}
    >
      {stepTitle !== null && (
        <div className="flex h-7 shrink-0 items-center gap-1 px-2 text-caption text-muted-foreground">
          <button
            type="button"
            aria-label={t('palette.back')}
            className="flex size-6 items-center justify-center rounded-md hover:bg-state-hover focus-inset"
            onClick={() => goBack()}
          >
            <ArrowLeftIcon aria-hidden className="size-3.5" />
          </button>
          <span className="min-w-0 truncate">{stepTitle}</span>
        </div>
      )}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        <SearchIcon
          aria-hidden
          className="size-4 shrink-0 text-subtle-foreground"
        />
        <Combobox.Input
          ref={inputRef}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-invalid={nameError || undefined}
          onKeyDown={onInputKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-ui text-foreground outline-hidden placeholder:text-muted-foreground"
        />
        {/* No Esc key under a finger; its room keeps the placeholder whole at 360 px. */}
        <KeyPlate className="touch:hidden">Esc</KeyPlate>
      </div>
      {nameError && (
        <p
          role="alert"
          className="shrink-0 px-3 pt-1.5 text-caption text-destructive"
        >
          {t('section.nameRequired')}
        </p>
      )}
      <Combobox.List className="min-h-0 flex-1 overflow-y-auto p-1">
        {list()}
      </Combobox.List>
    </Combobox.Root>
  );
}

/** A conversation found by the palette's search (search-result.md, «В палитре»): the project, where found and the snippet in one line. */
function PaletteMatch({
  match,
  position,
  now,
}: {
  match: ConversationMatch;
  position: number;
  now: Date;
}) {
  const { title, date, project, where, name } = useMatchText(match, now);
  const snippet = match.snippet === null ? '' : plainLine(match.snippet.text);

  const detail = [project ?? '', where ?? '', snippet]
    .filter((part) => part !== '')
    .join(' · ');

  return (
    <Combobox.Item
      value={{ kind: 'match', match, position }}
      aria-label={name}
      className={cn(
        ROW,
        'h-auto min-h-8 flex-col items-stretch gap-0.5 py-1.5',
      )}
    >
      <span className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {date}
        </span>
      </span>
      {detail !== '' && (
        <span className="truncate text-caption text-muted-foreground">
          {detail}
        </span>
      )}
    </Combobox.Item>
  );
}

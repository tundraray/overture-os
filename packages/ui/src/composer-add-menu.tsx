'use client';
import { useRef, useState, type ReactNode } from 'react';
import { PaperclipIcon, PlusIcon, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { TooltipIconButton } from './tooltip-icon-button';
import { StateBadge } from './state-badge';

/** A `ghost` icon button of the toolbar («+», plan mode): `--muted-foreground`, `--foreground` under hover. */
export const COMPOSER_ICON_BUTTON =
  'text-muted-foreground hover:text-foreground size-8 p-0 touch:size-10';

export function ComposerAddMenu({
  maxFileMb,
  onOpen,
  attach,
  field,
  disabled,
  tour,
  children,
}: {
  maxFileMb: number | undefined;
  attach: (files: readonly File[]) => void;
  field: false | (() => HTMLElement | null);
  onOpen?: () => void;
  disabled?: boolean;
  tour?: string;
  children?: ReactNode;
}) {
  const t = useTranslations('chat.composer');
  const picker = useRef<HTMLInputElement>(null);
  // A chosen item sends focus to the message field when the menu closes; any other close returns it to «+».
  const [chose, setChose] = useState(false);

  return (
    <>
      <input
        ref={picker}
        type="file"
        name="attach"
        multiple
        hidden
        onChange={(event) => {
          const input = event.currentTarget;
          attach(Array.from(input.files ?? []));
          // The same file can be chosen again.
          input.value = '';
        }}
      />
      <DropdownMenu
        onOpenChange={(open, { reason }) => {
          if (open) onOpen?.();
          setChose(!open && reason === 'item-press');
        }}
      >
        <DropdownMenuTrigger
          render={
            <TooltipIconButton
              tooltip={t('add')}
              side="bottom"
              type="button"
              variant="ghost"
              size="icon"
              className={COMPOSER_ICON_BUTTON}
              aria-label={t('add')}
              data-tour={tour}
              disabled={disabled}
            />
          }
        >
          <PlusIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          finalFocus={field === false ? false : chose ? field : true}
          className="max-h-[min(20rem,var(--available-height))] w-sm max-w-[calc(100vw-2rem)]"
        >
          <ComposerActionRow
            icon={PaperclipIcon}
            name={t('attach.name')}
            hint={
              maxFileMb === undefined
                ? t('attach.hintUnknown')
                : t('attach.hint', { max: maxFileMb })
            }
            onClick={() => picker.current?.click()}
          />

          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

type ActionRowProps = Pick<
  Parameters<typeof DropdownMenuItem>[0],
  'onClick' | 'render' | 'disabled'
> & {
  icon: LucideIcon;
  name: string;
  /** The record's source after the name, as the record label puts it (" · plugin {name}"). */
  source?: string | null;
  hint: string;
  /** A source badge to the right of the name. */
  mark?: string | null;
};

export function ComposerActionRow({
  icon: Icon,
  name,
  source = null,
  hint,
  mark = null,
  ...item
}: ActionRowProps) {
  return (
    <DropdownMenuItem className="items-start py-1.5" {...item}>
      <Icon aria-hidden className="text-muted-foreground mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 gap-1">
          <span className="truncate">{name}</span>
          {source != null && (
            <span className="text-muted-foreground max-w-1/2 shrink-0 truncate">
              · {source}
            </span>
          )}
        </span>
        <span className="text-muted-foreground truncate text-caption">
          {hint}
        </span>
      </span>
      {mark !== null && <StateBadge variant="source">{mark}</StateBadge>}
    </DropdownMenuItem>
  );
}

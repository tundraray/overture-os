'use client';
import { X, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { cn } from './utils';

/**
 * The chip variant, and the action chip with the action's icon and name and no hint; sent — without "✕" (record-label.md).
 * A mention's pill in the field is the same chip with its own names and a narrower name (mention.md, «В поле»).
 */
export function Chip({
  icon: Icon,
  name,
  plugin,
  title,
  label = name,
  removeLabel,
  nameClassName,
  onRemove,
  className,
}: {
  icon: LucideIcon;
  name: string;
  /** A plugin's record names its plugin after the name (record-label.md, the chip variant). */
  plugin?: string;
  title?: string;
  /** The group's accessible name; the name by default. */
  label?: string;
  /** The accessible name of "✕"; record-label's «Remove: {name}» by default. */
  removeLabel?: string;
  nameClassName?: string;
  onRemove?: () => void;
  className?: string;
}) {
  const t = useTranslations('common');
  return (
    <span
      role="group"
      aria-label={label}
      title={title}
      className={cn(
        'bg-muted animate-in fade-in-0 inline-flex h-7 max-w-full items-center gap-1.5 rounded-md py-1 pl-2.5 duration-150',
        onRemove === undefined ? 'pr-2.5' : 'pr-1',
        className,
      )}
    >
      <Icon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
      <span
        className={cn(
          'text-foreground min-w-0 truncate text-ui font-medium',
          nameClassName,
        )}
      >
        {name}
      </span>
      {plugin !== undefined && (
        <span className="text-muted-foreground shrink-0 text-caption">
          · {plugin}
        </span>
      )}
      {onRemove !== undefined && (
        <button
          type="button"
          aria-label={removeLabel ?? t('removeNamed', { name })}
          onClick={onRemove}
          className="text-muted-foreground hover:bg-state-hover focus-visible:bg-accent inline-flex size-5 shrink-0 items-center justify-center rounded-sm"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </span>
  );
}

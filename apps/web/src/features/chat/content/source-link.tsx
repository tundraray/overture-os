'use client';

import {
  createContext,
  useContext,
  useState,
  type ComponentProps,
  type FC,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useTranslations } from 'next-intl';
import { ToolSourceSchema, type ToolSource } from '@overture-os/contracts';

import { HoverCard } from '@/components/ui/popover';
import { webPageHref } from '@/lib/href';
import { isFinePointer } from '@/lib/focus';
import { cn } from '@/lib/utils';

/**
 * The source a `source` part of a turn's message carries (chat-aui-model KD-6): its number, title and address; null
 * for any other part.
 */
export function toolSourceOf(part: {
  readonly type: string;
}): ToolSource | null {
  if (part.type !== 'source') return null;
  return (
    ToolSourceSchema.safeParse({
      number: Reflect.get(part, 'number'),
      title: Reflect.get(part, 'title'),
      url: Reflect.get(part, 'url'),
    }).data ?? null
  );
}

/**
 * The sources a text's `[n]` marks lead to (chat-aui-model KD-6, DC-4): the `source` parts that stand before the text
 * `textId` in its turn's message, the nearest one with a number replacing an earlier one; sorted by number.
 */
export function sourcesBefore(
  parts: readonly { readonly type: string; readonly id?: unknown }[],
  textId: string | null,
): readonly ToolSource[] {
  const sources = new Map<number, ToolSource>();
  for (const part of parts) {
    if (part.type === 'text' && part.id === textId) break;
    const source = toolSourceOf(part);
    if (source !== null) sources.set(source.number, source);
  }
  return [...sources.values()].sort((a, b) => a.number - b.number);
}

/**
 * The turn's sources an answer's `[n]` marks lead to (chat-elements KD-1). Only the answer's text provides it, so
 * reasoning, documents and reports drawn by the same markdown keep their numbers as text.
 */
export const AnswerSourcesContext = createContext<readonly ToolSource[] | null>(
  null,
);

/** The pill under the mark and the chip: hover and focus as source-link.md «States». */
const TRIGGER_CLASS =
  'bg-surface-recessed text-muted-foreground hover:bg-state-hover hover:text-foreground data-popup-open:bg-state-hover data-popup-open:text-foreground rounded-sm text-caption tabular-nums transition-colors duration-(--duration-fast) hover:duration-0';

type SourceLinkProps = {
  source: ToolSource;
  className: string;
  children: ReactNode;
};

/**
 * One source in either form (source-link.md): a new-tab link when its address is a web page (NFR-01), else a button;
 * hover, focus and a first touch show the card with its title and address, drawn as text. A web page's card shows the
 * host and path of the parsed address, so the text cannot claim another site than the link opens.
 */
const SourceLink: FC<SourceLinkProps> = ({ source, className, children }) => {
  const t = useTranslations('chat.source');
  const [open, setOpen] = useState(false);
  const page = webPageHref(source.url);
  const title = source.title === '' ? source.url : source.title;
  const label = t('label', { number: source.number, title });

  const onClick = (event: MouseEvent) => {
    // A finger's first touch shows the card; its title opens the source.
    if (page !== null && !open && !isFinePointer()) event.preventDefault();
  };
  const triggerProps = {
    className: cn(TRIGGER_CLASS, className),
    onClick,
  } satisfies ComponentProps<'a'>;

  return (
    <HoverCard
      open={open}
      onOpenChange={setOpen}
      nativeButton={page === null}
      // Base UI names a non-button trigger a button; a source with a web address stays a link (source-link.md).
      role={page === null ? undefined : 'link'}
      trigger={
        page === null ? (
          <button type="button" {...triggerProps} />
        ) : (
          <a
            href={page.href}
            target="_blank"
            rel="noopener noreferrer"
            {...triggerProps}
          />
        )
      }
      className="w-auto max-w-80 gap-1 p-3"
      card={
        <>
          <p className="flex min-w-0 items-start gap-1.5">
            <span className="bg-surface-recessed text-muted-foreground shrink-0 rounded-sm px-1 text-caption tabular-nums">
              {source.number}
            </span>
            {page === null ? (
              <span className="text-foreground line-clamp-2 min-w-0 font-medium break-words">
                {title}
              </span>
            ) : (
              <a
                href={page.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground line-clamp-2 min-w-0 font-medium break-words hover:underline"
              >
                {title}
                <span className="sr-only"> {t('newTab')}</span>
              </a>
            )}
          </p>
          <p className="text-muted-foreground truncate text-caption">
            {page === null ? source.url : page.address}
          </p>
          {page === null && (
            <p className="text-muted-foreground text-caption">{t('notWeb')}</p>
          )}
        </>
      }
    >
      <span aria-hidden className="contents">
        {children}
      </span>
      <span className="sr-only">
        {label}
        {page !== null && ` ${t('newTab')}`}
      </span>
    </HoverCard>
  );
};

/**
 * `[n]` of an answer's text (EL-01): a mark of the turn's source with that number, or the text as written when the
 * text has no sources or none with the number (source-link.md, «Номер без источника»).
 */
export const SourceMark: FC<{ number: number; children: ReactNode }> = ({
  number,
  children,
}) => {
  const sources = useContext(AnswerSourcesContext);
  const source = sources?.find((each) => each.number === number);
  if (source === undefined) return <>{children}</>;
  return (
    <SourceLink
      source={source}
      // 18 px on the text's baseline, 2 px from the word before it; 24 px to a finger.
      className="relative ms-0.5 inline-flex h-[18px] items-center px-1 align-baseline after:absolute after:-inset-[3px] after:content-[''] after:pointer-fine:hidden"
    >
      {source.number}
    </SourceLink>
  );
};

/**
 * The block «Sources» of a tool call's details (TL-07; tool-call.md, part 10): its first block, the chips of the call's
 * sources in number order, a 1 px line between it and the arguments; nothing without sources.
 */
export const SourceChips: FC<{ sources: readonly ToolSource[] }> = ({
  sources,
}) => {
  const t = useTranslations('chat.tool');
  if (sources.length === 0) return null;
  return (
    <div
      data-slot="tool-call-sources"
      role="region"
      aria-label={t('sources')}
      className="flex flex-col gap-1 border-b pb-2"
    >
      <p className="text-muted-foreground text-caption font-medium">
        {t('sources')}
      </p>
      <div className="flex flex-wrap gap-1">
        {sources.map((source) => (
          <SourceLink
            key={source.number}
            source={source}
            className="flex h-[22px] max-w-[200px] min-w-0 items-center gap-1 border px-1.5 touch:h-8"
          >
            <span>{source.number}</span>
            <span className="text-foreground truncate">
              {source.title === '' ? source.url : source.title}
            </span>
          </SourceLink>
        ))}
      </div>
    </div>
  );
};

'use client';

import {
  CheckIcon,
  CopyIcon,
  GitBranchIcon,
  LinkIcon,
  LoaderCircle,
  Quote,
  StarIcon,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { useTranslations } from 'use-intl';

import type { TurnTime } from '@overture-os/client';

import { formatDuration } from './formats';
import { TooltipIconButton } from './tooltip-icon-button';
import { cn } from './utils';

/** The row sets the same square target for all message actions, including those added by the shell. */
const MESSAGE_ACTIONS_CLASS =
  "text-muted-foreground flex min-w-0 flex-wrap items-center gap-2 [&_button]:size-7 [&_button]:p-0 [&_button:hover]:bg-transparent [&_button:hover]:text-foreground [&_button_svg:not([class*='size-'])]:size-4 touch:[&_button]:size-9 touch:[&_button_svg:not([class*='size-'])]:size-5";

/** One such button on its own: the copy button of a code block (foundations, Spacing & Density). */
export const ACTION_BUTTON_CLASS =
  "text-muted-foreground size-7 p-0 hover:bg-transparent hover:text-foreground [&_svg:not([class*='size-'])]:size-4 touch:size-9 touch:[&_svg:not([class*='size-'])]:size-5";

export const actionVisibility = (isLast: boolean) =>
  isLast
    ? undefined
    : 'opacity-0 transition-opacity duration-150 group-hover/message:opacity-100 group-focus-within/message:opacity-100 pointer-coarse:opacity-100';

export function MessageActions({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn(MESSAGE_ACTIONS_CLASS, className)} />;
}

export function AnswerFooter({
  children,
}: Pick<ComponentProps<'div'>, 'children'>) {
  return (
    <div
      data-slot="aui_assistant-message-footer"
      className="-ms-1.5 flex min-h-8 flex-wrap items-center justify-between gap-x-3 pt-1 touch:-ms-2 touch:min-h-10"
    >
      {children}
    </div>
  );
}

export function TurnTimeCaption({
  time,
  running,
  last,
}: {
  time: Partial<TurnTime> | null | undefined;
  running: boolean;
  last: boolean;
}) {
  const t = useTranslations('chat.turnTime');
  const tFormats = useTranslations('formats');
  if (time?.totalStreamTime === undefined || running) return null;

  const total = formatDuration(tFormats, time.totalStreamTime);
  return (
    <span
      data-slot="turn-time"
      // The wrapped line starts at the text's edge, past the row's pull towards the icons.
      className={cn(
        'text-muted-foreground ps-1.5 text-caption tabular-nums touch:ps-2 @max-[24rem]:basis-full',
        actionVisibility(last),
      )}
    >
      {time.firstTokenTime === undefined
        ? t('total', { total })
        : t('full', {
            firstToken: formatDuration(tFormats, time.firstTokenTime),
            total,
          })}
    </span>
  );
}

export function CopyAction({
  copied,
  onCopy,
  className,
}: {
  copied: boolean;
  onCopy: () => void;
  className?: string;
}) {
  const t = useTranslations('chat');
  return (
    <TooltipIconButton
      tooltip={t('copy')}
      onClick={onCopy}
      className={className}
    >
      {copied ? (
        <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
      ) : (
        <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
      )}
    </TooltipIconButton>
  );
}

export function useCopyFeedback(duration = 3000) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    copied,
    showCopied: () => {
      clearTimeout(timer.current);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), duration);
    },
  };
}

export function MessageLinkAction({ copy }: { copy: () => Promise<boolean> }) {
  const t = useTranslations('shell.link');
  const { copied, showCopied } = useCopyFeedback(2000);
  return (
    <TooltipIconButton
      tooltip={t('toMessage')}
      onClick={() =>
        void copy().then((ok) => {
          if (ok) showCopied();
        })
      }
    >
      {copied ? (
        <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
      ) : (
        <LinkIcon className="animate-in zoom-in-75 fade-in duration-150" />
      )}
    </TooltipIconButton>
  );
}

/** Only a selection entirely inside this message overrides the full text. */
function selectionIn(root: Element | null): string | null {
  const selection = document.getSelection();
  if (root === null || selection === null || selection.isCollapsed) return null;

  const inside = (node: Node | null) =>
    node !== null &&
    root.contains(node) &&
    (node instanceof Element ? node : node.parentElement)?.closest(
      '[data-message-id]',
    ) === root;

  const text = selection.toString().trim();
  return text !== '' &&
    inside(selection.anchorNode) &&
    inside(selection.focusNode)
    ? text
    : null;
}

export function QuoteAction({
  getText,
  quote,
}: {
  getText: () => string;
  quote: (text: string) => void;
}) {
  const t = useTranslations('chat.selection');
  return (
    <TooltipIconButton
      tooltip={t('quote')}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) =>
        quote(
          selectionIn(event.currentTarget.closest('[data-message-id]')) ??
            getText(),
        )
      }
    >
      <Quote />
    </TooltipIconButton>
  );
}

export function ComposerQuote({
  text,
  dismiss,
}: {
  text: string;
  dismiss: () => void;
}) {
  const t = useTranslations('chat.selection');
  return (
    <div
      role="group"
      aria-label={t('quoteBlock')}
      data-slot="aui_composer-quote"
      className="order-0 flex items-start gap-2 px-3 pt-3 duration-(--duration-fast) ease-out animate-in fade-in-0 motion-reduce:animate-none"
    >
      <span className="text-muted-foreground line-clamp-3 min-w-0 flex-1 border-s-2 ps-3 text-reading whitespace-pre-line">
        {text}
      </span>
      <button
        type="button"
        aria-label={t('removeQuote')}
        onClick={dismiss}
        className="text-muted-foreground hover:bg-state-hover focus-visible:bg-accent inline-flex size-5 shrink-0 items-center justify-center rounded-sm"
      >
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  );
}

export function BranchAction({ branch }: { branch: () => Promise<unknown> }) {
  const t = useTranslations('chat.branch');
  const [pending, setPending] = useState(false);

  async function run() {
    setPending(true);

    try {
      await branch();
    } finally {
      setPending(false);
    }
  }

  return (
    <TooltipIconButton
      tooltip={t('fromHere')}
      disabled={pending}
      onClick={() => void run()}
    >
      {pending ? (
        <LoaderCircle className="animate-spin" aria-hidden />
      ) : (
        <GitBranchIcon aria-hidden />
      )}
    </TooltipIconButton>
  );
}

export const STAR_ICON_CLASS = {
  off: 'text-subtle-foreground',
  on: 'fill-current text-foreground',
} as const;

export function StarAction({
  starred,
  toggle,
}: {
  starred: boolean;
  toggle: () => void;
}) {
  const t = useTranslations('chat.star');
  return (
    <TooltipIconButton
      tooltip={t(starred ? 'remove' : 'add')}
      aria-label={t('name')}
      aria-pressed={starred}
      onClick={toggle}
    >
      <StarIcon className={STAR_ICON_CLASS[starred ? 'on' : 'off']} />
    </TooltipIconButton>
  );
}

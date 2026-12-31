'use client';

import { LoaderCircle, MessageSquareQuote } from 'lucide-react';
import { useTranslations } from 'use-intl';

import { Button } from './button';
import { startOf } from './start-of';
import { TooltipIconButton } from './tooltip-icon-button';

export function BesideHeading({
  title,
  open,
}: {
  title: string;
  open: () => void;
}) {
  const t = useTranslations('shell.panel.beside');
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b">
      <p className="text-foreground min-w-0 flex-1 truncate text-ui font-medium">
        {title}
      </p>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('openName', { name: title })}
        onClick={open}
      >
        {t('open')}
      </Button>
    </div>
  );
}

type AskProps = {
  pending: boolean;
  ask: (quote: string, opener: HTMLElement | null) => void;
  text: string;
};

export function AskAsideAction({ pending, ask, text }: AskProps) {
  const t = useTranslations('chat.aside');
  return (
    <TooltipIconButton
      tooltip={t('ask')}
      disabled={pending}
      onClick={(event) => ask(startOf(text, 200), event.currentTarget)}
    >
      <AsideIcon pending={pending} />
    </TooltipIconButton>
  );
}

export function AskAsideSelection({ pending, ask, text }: AskProps) {
  const t = useTranslations('chat.aside');
  return (
    <Button
      variant="outline"
      size="sm"
      className="pointer-coarse:h-10 [&_svg]:size-3.5"
      tabIndex={-1}
      disabled={pending}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => ask(text, null)}
    >
      <AsideIcon pending={pending} />
      {t('ask')}
    </Button>
  );
}

function AsideIcon({ pending }: { pending: boolean }) {
  return pending ? (
    <LoaderCircle aria-hidden className="animate-spin" />
  ) : (
    <MessageSquareQuote aria-hidden />
  );
}

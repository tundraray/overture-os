'use client';

import type { ComponentProps, ReactElement, ReactNode, Ref } from 'react';
import { useRender } from '@base-ui/react/use-render';
import { PageFade, pageColumn, useScrolled } from './page-column';
import { cn } from './utils';
import { Button } from './button';
import { TooltipIconButton } from './tooltip-icon-button';
import { CornerDownLeftIcon, SquareIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

type ChatFrameProps = ComponentProps<'div'> & {
  viewport: ReactElement;
  feedRef?: Ref<HTMLDivElement>;
  welcome: ReactElement | false;
  footer: ReactElement;
  overlay?: ReactNode;
};

/** Keep the feed and composer in one column while each client owns scrolling and input. */
export function ChatFrame({
  viewport,
  feedRef,
  welcome,
  footer,
  overlay,
  children,
  className,
  ...props
}: ChatFrameProps) {
  const { scrolled, onScroll } = useScrolled();
  const dock = useRender({
    render: footer,
    props: {
      className: cn(
        'bg-background flex flex-col gap-2 overflow-visible pb-[max(1rem,env(safe-area-inset-bottom))]',
        'before:from-background before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-linear-to-t before:to-transparent',
        welcome
          ? 'max-md:sticky max-md:bottom-0 max-md:mt-auto md:before:hidden'
          : 'sticky bottom-0 mt-auto',
      ),
    },
  });
  const content = useRender({
    render: viewport,
    props: {
      onScroll,
      className: 'relative flex flex-1 flex-col overflow-x-auto',
      children: (
        <div
          ref={feedRef}
          className={cn(
            pageColumn('narrow'),
            'flex flex-1 flex-col pt-2',
            welcome && 'md:justify-center',
          )}
        >
          {welcome}
          {children}
          {dock}
        </div>
      ),
    },
  });
  return (
    <div
      {...props}
      className={cn(
        'bg-background @container relative flex h-full flex-col',
        className,
      )}
    >
      <PageFade visible={scrolled} />
      {content}
      {overlay}
    </div>
  );
}

export function ChatFeed({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('feed mb-4 empty:hidden', className)} />;
}

/** Web already has a page heading in the header. In Desktop the greeting is the heading. */
export function ChatWelcome({
  as: Title,
  title,
  hint,
}: {
  as: 'p' | 'h1';
  title: string;
  hint: string;
}) {
  return (
    <div className="mb-6 flex flex-col items-center gap-2 px-2 text-center max-md:my-auto">
      <Title className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both text-display duration-300 ease-(--ease-out)">
        {title}
      </Title>
      <p className="text-muted-foreground animate-in fade-in slide-in-from-bottom-2 fill-mode-both text-body duration-300 ease-(--ease-out) [animation-delay:80ms]">
        {hint}
      </p>
    </div>
  );
}

export function UserMessageRoot({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      {...props}
      data-slot="aui_user-message-root"
      data-role="user"
      className={cn('group/message flex flex-col items-end gap-1', className)}
    />
  );
}

export function AnswerRoot({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      {...props}
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      className={cn('group/message relative isolate', className)}
    />
  );
}

export function UserMessageContent({
  children,
  actions,
}: {
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col items-end">
      {children}
      <div className="pt-1 pe-3 peer-empty:hidden">{actions}</div>
    </div>
  );
}

export function ChatMessageRow({
  role,
  className,
  children,
  ...props
}: Omit<ComponentProps<'div'>, 'role'> & { role: 'user' | 'assistant' }) {
  return (
    <div
      className={cn(
        role === 'user'
          ? 'aui-user-message-content peer ring-border-seam bg-surface-recessed text-foreground text-reading max-w-[70%] rounded-2xl px-4 py-2.5 ring-1 ring-inset wrap-break-word outline-none empty:hidden'
          : 'turn text-foreground text-ui wrap-break-word',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export const COMPOSER_INPUT =
  'order-3 caret-primary placeholder:text-subtle-foreground max-h-[50dvh] min-h-9 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-reading outline-none';

export function ChatComposer({
  children,
  toolbar,
}: {
  children: ReactNode;
  toolbar: ReactNode;
}) {
  return (
    <div
      data-slot="aui_composer-shell"
      className="bg-background shadow-lift @container focus-within:border-input has-[textarea:focus-visible]:outline-ring flex w-full cursor-text flex-col rounded-3xl border has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-1"
    >
      {children}
      <div className="relative order-4 flex items-center justify-between gap-3 pt-1.5 pr-[13px] pb-2 pl-3.5">
        {toolbar}
      </div>
    </div>
  );
}

/** "Send" stays available while the agent works (FR-16); stopping the agent is "Interrupt". */
export function ComposerToolbar({
  sendDisabled,
  sendHint,
  sendBlockedHint,
  actions,
  picker,
  interrupt,
}: {
  interrupt: ReactNode;
  sendDisabled: boolean;
  /** The send button's tooltip: MC-4 while a tile failed to upload. */
  sendHint: string;
  /** The tooltip explains why the button is unavailable, so it shows on the disabled button too. */
  sendBlockedHint: boolean;
  actions: ReactNode;
  picker: ReactNode;
}) {
  const t = useTranslations('chat');

  return (
    <>
      <div className="flex min-w-8 shrink-0 items-center gap-1">{actions}</div>
      <div className="flex min-w-0 items-center gap-1">
        {picker}
        {interrupt}
        {/* The form's own submit button (conversation-files KD-2): the library's "Send" stays disabled without
            text, so a message with only files could not go. */}
        <TooltipIconButton
          tooltip={sendHint}
          side="bottom"
          type="submit"
          variant="default"
          size="icon"
          // Focusable while disabled it carries `aria-disabled`, not `disabled`: it must look unavailable all the same.
          className="size-auto h-8 px-2 touch:h-10 touch:px-3 aria-disabled:opacity-50"
          aria-label={t('composer.send')}
          disabled={sendDisabled}
          // A native disabled button gets no hover: the MC-4 hint of a failed tile must still show.
          focusableWhenDisabled={sendBlockedHint}
        >
          <CornerDownLeftIcon className="size-4" />
        </TooltipIconButton>
      </div>
    </>
  );
}

export function ComposerInterruptButton({
  label,
  ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button
      {...props}
      size="sm"
      variant="secondary"
      className="max-[30rem]:aspect-square max-[30rem]:px-0"
    >
      <SquareIcon aria-hidden className="size-3.5 fill-current" />
      <span className="max-[30rem]:sr-only">{label}</span>
    </Button>
  );
}

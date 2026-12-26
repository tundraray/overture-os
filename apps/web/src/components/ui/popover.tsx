'use client';

import { useId, type ReactElement, type ReactNode } from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { cn } from '@/lib/utils';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  SHEET_BACKDROP,
  SHEET_DIALOG_PADDING,
  SHEET_POPUP,
  SHEET_POSITIONER,
  SheetHandle,
} from '@/components/ui/bottom-sheet';
import { useIsMobile } from '@/hooks/use-mobile';

/** In the bottom sheet the popover is modal, like a menu and a dialog: focus stays in it, the page does not scroll. */
function Popover<Payload = unknown>({
  modal,
  ...props
}: PopoverPrimitive.Root.Props<Payload>) {
  const sheet = useIsMobile();
  return (
    <PopoverPrimitive.Root
      data-slot="popover"
      modal={sheet ? true : modal}
      {...props}
    />
  );
}

function PopoverContent({
  className,
  side = 'bottom',
  sideOffset = 4,
  align = 'center',
  alignOffset = 0,
  anchor,
  children,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    'align' | 'alignOffset' | 'side' | 'sideOffset' | 'anchor'
  >) {
  const sheet = useIsMobile();
  const t = useTranslations('common');
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Backdrop className={SHEET_BACKDROP} />
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        anchor={anchor}
        className={cn(
          'isolate z-50 data-anchor-hidden:invisible max-md:visible!',
          SHEET_POSITIONER,
        )}
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            'z-50 flex w-72 origin-(--transform-origin) flex-col gap-3 rounded-md border bg-popover p-4 text-ui text-popover-foreground shadow-md duration-(--duration-fast) ease-out data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
            SHEET_POPUP,
            SHEET_DIALOG_PADDING,
            className,
          )}
          {...props}
        >
          <SheetHandle />
          {children}
          {/* Base UI traps focus in a modal popover only when it has a close part; the sheet needs the trap. */}
          {sheet && (
            <PopoverPrimitive.Close
              render={<Button variant="ghost" size="sm" />}
              className="sr-only focus-visible:not-sr-only focus-visible:self-end"
            >
              {t('close')}
            </PopoverPrimitive.Close>
          )}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

/**
 * A layer beside a place in a text the user is writing. Focus stays in the text unless the layer takes it, so on a narrow
 * screen it stands at the text too and never becomes a bottom sheet. The caller draws it while it is open.
 */
function TextPopover({
  anchor,
  side = 'bottom',
  sideOffset = 4,
  align = 'start',
  takesFocus = false,
  onClose,
  className,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    'anchor' | 'side' | 'sideOffset' | 'align'
  > & {
    takesFocus?: boolean;
    /** Esc, a press elsewhere or focus gone from the layer. */
    onClose?: () => void;
  }) {
  return (
    <PopoverPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose?.();
      }}
    >
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          anchor={anchor}
          side={side}
          sideOffset={sideOffset}
          align={align}
          collisionPadding={8}
          className="isolate z-50 data-anchor-hidden:invisible"
        >
          <PopoverPrimitive.Popup
            data-slot="text-popover"
            initialFocus={takesFocus}
            finalFocus={false}
            className={cn(
              'flex max-w-(--available-width) flex-col rounded-md border bg-popover text-ui text-popover-foreground shadow-md duration-(--duration-fast) ease-out animate-in fade-in-0 motion-reduce:animate-none',
              className,
            )}
            {...props}
          />
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/** Why a hover card opens or closes: Base UI's reasons, and the trigger's own focus and blur. */
export type HoverCardReason =
  PopoverPrimitive.Root.ChangeEventReason | 'trigger-focus-in' | 'trigger-blur';

type HoverCardProps = {
  open: boolean;
  onOpenChange: (open: boolean, reason: HoverCardReason) => void;
  /** The element the trigger renders as; it gets the card's description while the card is open. */
  trigger: ReactElement;
  /** The trigger's own content. */
  children: ReactNode;
  /** The card's content, drawn as text: it takes no focus on open and returns none on close. */
  card: ReactNode;
  nativeButton?: boolean;
  role?: string;
  onClick?: () => void;
  align?: PopoverPrimitive.Positioner.Props['align'];
  className?: string;
};

/**
 * A card above its trigger that hover and focus show (source-link.md, conversation-meter.md): it stays while focus
 * moves into it, and describes the trigger while open. The caller owns `open`, so it can keep the card pinned.
 */
function HoverCard({
  open,
  onOpenChange,
  trigger,
  children,
  card,
  nativeButton,
  role,
  onClick,
  align,
  className,
}: HoverCardProps) {
  const cardId = useId();
  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => onOpenChange(next, details.reason)}
    >
      <PopoverPrimitive.Trigger
        openOnHover
        closeDelay={150}
        nativeButton={nativeButton}
        role={role}
        render={trigger}
        aria-describedby={open ? cardId : undefined}
        onClick={onClick}
        onFocus={() => onOpenChange(true, 'trigger-focus-in')}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (
            next instanceof Node &&
            document.getElementById(cardId)?.contains(next)
          )
            return;
          onOpenChange(false, 'trigger-blur');
        }}
      >
        {children}
      </PopoverPrimitive.Trigger>
      <PopoverContent
        id={cardId}
        side="top"
        align={align}
        initialFocus={false}
        finalFocus={false}
        className={className}
      >
        {card}
      </PopoverContent>
    </Popover>
  );
}

export { HoverCard, Popover, PopoverContent, TextPopover };

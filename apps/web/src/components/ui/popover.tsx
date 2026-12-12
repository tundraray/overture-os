'use client';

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

export { Popover, PopoverContent };

'use client';

import * as React from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { cn } from '@/lib/utils';

import { Button } from '@/components/ui/button';
import {
  SHEET_DIALOG_PADDING,
  SHEET_POPUP,
  SHEET_POSITIONER,
  SheetHandle,
} from '@/components/ui/bottom-sheet';
import { XIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

/* Shared with alert-dialog: both are the modal level of the design system (Shape & Elevation). */

export const DIALOG_OVERLAY =
  'fixed inset-0 isolate z-50 bg-black/40 duration-(--duration-normal) ease-out data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 max-md:duration-(--duration-panel) max-md:ease-panel';

/** Centred above 768 px; below it the bottom sheet, its buttons at full width with the main one on top. */
export const DIALOG_POPUP = cn(
  'fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-background p-6 text-ui text-foreground duration-(--duration-normal) ease-out data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
  SHEET_POSITIONER,
  SHEET_POPUP,
  SHEET_DIALOG_PADDING,
);

export const DIALOG_HEADER = 'flex flex-col gap-1.5 text-left';

export const DIALOG_FOOTER =
  'flex flex-col-reverse gap-2 md:flex-row md:justify-end';

export const DIALOG_TITLE = 'text-heading font-semibold';

export const DIALOG_DESCRIPTION =
  'text-body text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground';

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

/**
 * The window of a dialog, marked modal: Base UI does not mark it itself, and the shell's shortcuts stand aside while
 * a modal window is open (history-organisation KD-4).
 */
function DialogPopup(props: DialogPrimitive.Popup.Props) {
  return <DialogPrimitive.Popup aria-modal="true" {...props} />;
}

/** `default` — 384 px; `wide` — 480 px, for a dialog with a list or a long form. */
const DIALOG_CONTENT_SIZE = {
  default: 'sm:max-w-sm',
  wide: 'sm:max-w-120',
} as const;

function DialogContent({
  className,
  children,
  showCloseButton = true,
  closeDisabled = false,
  size = 'default',
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
  /** "✕" stays in sight but does nothing now; Esc and a press outside are left to `onOpenChange`. */
  closeDisabled?: boolean;
  size?: keyof typeof DIALOG_CONTENT_SIZE;
}) {
  const t = useTranslations('common');
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="dialog-overlay"
        className={DIALOG_OVERLAY}
      />
      <DialogPopup
        data-slot="dialog-content"
        className={cn(
          DIALOG_POPUP,
          'shadow-sm',
          DIALOG_CONTENT_SIZE[size],
          className,
        )}
        {...props}
      >
        <SheetHandle />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            disabled={closeDisabled}
            render={
              <Button
                variant="ghost"
                className="absolute top-4 right-4 max-md:top-2 max-md:right-2"
                size="icon-sm"
              />
            }
          >
            <XIcon />
            <span className="sr-only">{t('close')}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPopup>
    </DialogPrimitive.Portal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn(DIALOG_HEADER, className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean;
}) {
  const t = useTranslations('common');
  return (
    <div
      data-slot="dialog-footer"
      className={cn(DIALOG_FOOTER, className)}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          {t('close')}
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(DIALOG_TITLE, className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(DIALOG_DESCRIPTION, className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
};

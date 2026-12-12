'use client';

import type { KeyboardEvent, ReactNode } from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { SheetHandle } from '@/components/ui/bottom-sheet';
import {
  DIALOG_OVERLAY,
  DIALOG_POPUP,
  DIALOG_TITLE,
  Dialog,
  DialogPopup,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { COUNTER_ROOM, StepCounter, type StepPlace } from './form-steps';

/**
 * A form card on a narrow screen (question-card.md, «Узкий экран»): the bottom sheet with the head's title — carrying
 * the step's counter where it names the step — the pinned line, the body that scrolls, and the row of actions under it.
 * It closes on Esc by itself.
 */
export function FormSheet({
  open,
  onOpenChange,
  title,
  titlePlace,
  pinned,
  initialFocus,
  finalFocus,
  onKeyDown,
  actions,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** The counter of the step the title names; null where it names none. */
  titlePlace: StepPlace | null;
  pinned: ReactNode;
  initialFocus: () => HTMLElement | null;
  finalFocus: () => HTMLElement | false | null;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className={DIALOG_OVERLAY} />
        <DialogPopup
          data-waiting-sheet
          initialFocus={initialFocus}
          finalFocus={finalFocus}
          onKeyDown={onKeyDown}
          className={cn(
            DIALOG_POPUP,
            'flex h-[92dvh] flex-col gap-0 overflow-hidden',
          )}
        >
          <SheetHandle />
          <div className="relative">
            <DialogPrimitive.Title
              className={cn(
                DIALOG_TITLE,
                'pb-2',
                titlePlace !== null && COUNTER_ROOM,
              )}
            >
              {title}
            </DialogPrimitive.Title>
            {titlePlace !== null && <StepCounter place={titlePlace} />}
          </div>
          {pinned}
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto pb-3 text-ui max-[30rem]:pt-2">
            {children}
          </div>
          <div className="border-border flex shrink-0 flex-wrap items-center gap-2 border-t pt-2">
            {actions}
          </div>
        </DialogPopup>
      </DialogPrimitive.Portal>
    </Dialog>
  );
}

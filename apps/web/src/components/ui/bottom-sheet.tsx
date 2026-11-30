/*
 * The bottom sheet (design system, bottom-sheet.md; Design Doc KD-7): below 768 px a menu, a list of
 * choices, a popover and a dialog stand at the bottom edge at full width. Each wrapper in components/ui
 * adds these classes to its own parts, so every screen gets the sheet without a change of its own.
 *
 * Base UI writes the position of a menu, a select and a popover into the positioner's inline style
 * (position, top, left, right, bottom, transform); the `!` classes below outweigh exactly those
 * properties. A Base UI upgrade that writes other properties shows up here first.
 */

/** The page under an open menu, select or popover: black 40 %, no blur; nothing above 768 px. */
export const SHEET_BACKDROP =
  'hidden max-md:fixed max-md:inset-0 max-md:z-50 max-md:block max-md:bg-black/40 max-md:transition-opacity max-md:duration-(--duration-panel) max-md:ease-panel max-md:data-starting-style:opacity-0 max-md:data-ending-style:opacity-0';

/** Pins Base UI's positioner, or a centred dialog, to the bottom edge over the coordinates it has. */
export const SHEET_POSITIONER =
  'max-md:fixed! max-md:inset-x-0! max-md:top-auto! max-md:bottom-0! max-md:w-full! max-md:transform-none! max-md:translate-none!';

/** A dialog's or a popover's parts sit 16 px from the sheet's edges, below the handle. */
export const SHEET_DIALOG_PADDING =
  'max-md:px-4 max-md:pt-0 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))]';

/**
 * The sheet itself: full width, up to 92 % of the screen, top corners xl, the device's safe area below.
 * It slides up over 220 ms instead of the overlay's fade and scale.
 */
export const SHEET_POPUP =
  'max-md:w-full! max-md:max-w-none! max-md:max-h-[92dvh]! max-md:min-w-0! max-md:overflow-y-auto max-md:rounded-t-xl! max-md:rounded-b-none! max-md:border max-md:border-b-0 max-md:bg-background! max-md:shadow-none! max-md:pb-[env(safe-area-inset-bottom)] max-md:[--tw-enter-scale:1]! max-md:[--tw-exit-scale:1]! max-md:[--tw-enter-opacity:1]! max-md:[--tw-exit-opacity:1]! max-md:[--tw-enter-translate-x:0]! max-md:[--tw-exit-translate-x:0]! max-md:[--tw-enter-translate-y:100%]! max-md:[--tw-exit-translate-y:100%]! max-md:duration-(--duration-panel)! max-md:ease-panel!';

/** Decorative: nobody drags the sheet; it closes by choice, Esc, a tap on the page or the dialog's cancel. */
export function SheetHandle() {
  return (
    <div
      aria-hidden
      data-slot="sheet-handle"
      className="hidden h-8 shrink-0 items-center justify-center max-md:flex"
    >
      <div className="h-1 w-10 rounded-full bg-muted-foreground/20" />
    </div>
  );
}

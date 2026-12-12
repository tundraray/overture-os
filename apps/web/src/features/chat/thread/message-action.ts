/**
 * TH-10: the row of a message's actions — as high as its buttons: 28 px buttons 8 px apart without a fill, 16 px icons
 * in `--muted-foreground`, `--foreground` under hover; under a finger on a narrow screen the row and buttons are 36 px,
 * icons 20 px (foundations, Spacing & Density). The row styles every button in it, so the actions other features put
 * there look the same. A button is at least that square and otherwise as wide as its content, so one with a text label
 * never spills over its neighbour.
 */
export const MESSAGE_ACTIONS_CLASS =
  "text-muted-foreground flex h-7 items-center gap-2 touch:h-9 [&_button]:h-7 [&_button]:w-auto [&_button]:min-w-7 [&_button]:p-0 [&_button:hover]:bg-transparent [&_button:hover]:text-foreground [&_button_svg:not([class*='size-'])]:size-4 touch:[&_button]:h-9 touch:[&_button]:min-w-9 touch:[&_button_svg:not([class*='size-'])]:size-5";

/** One such button on its own: the copy button of a code block (foundations, Spacing & Density). */
export const ACTION_BUTTON_CLASS =
  "text-muted-foreground size-7 p-0 hover:bg-transparent hover:text-foreground [&_svg:not([class*='size-'])]:size-4 touch:size-9 touch:[&_svg:not([class*='size-'])]:size-5";

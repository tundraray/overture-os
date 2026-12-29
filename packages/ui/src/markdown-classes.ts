/**
 * How each block of a Markdown text looks (foundations, answer text). The reading view and the block editor both take
 * these, so a text looks the same while it is read and while it is edited.
 */

/** Headings 4–6: Reading in 600, 16 px above, 4 px below. */
const HEADING_MINOR =
  'mt-4 mb-1 scroll-m-20 font-semibold first:mt-0 last:mb-0';

/** By heading level, 1–6. */
export const HEADING_CLASSES = [
  'aui-md-h1 mt-6 mb-2 scroll-m-20 text-display first:mt-0 last:mb-0',
  'aui-md-h2 mt-4 mb-1 scroll-m-20 text-title first:mt-0 last:mb-0',
  'aui-md-h3 mt-4 mb-1 scroll-m-20 text-heading first:mt-0 last:mb-0',
  `aui-md-h4 ${HEADING_MINOR}`,
  `aui-md-h5 ${HEADING_MINOR}`,
  `aui-md-h6 ${HEADING_MINOR}`,
] as const;

export const PARAGRAPH_CLASS = 'aui-md-p my-4 first:mt-0 last:mb-0';

/** Always underlined in the accent colour; hover thickens the underline and keeps the colour, so contrast holds. */
export const LINK_CLASS =
  'aui-md-a text-primary underline decoration-1 underline-offset-2 hover:decoration-2';

/** The text of a link whose address is not safe to open. */
export const UNSAFE_LINK_CLASS = 'aui-md-a-unsafe underline decoration-dotted';

export const BLOCKQUOTE_CLASS =
  'aui-md-blockquote text-muted-foreground border-border my-4 border-s-2 ps-4 first:mt-0 last:mb-0';

/** Items without a gap, the marker in a 26 px indent that a nested list repeats; 16 px around a top list. */
const LIST = 'my-4 ps-[26px] first:mt-0 last:mb-0 [li>&]:my-0';
export const BULLET_LIST_CLASS = `aui-md-ul list-disc ${LIST}`;
export const ORDERED_LIST_CLASS = `aui-md-ol list-decimal ${LIST}`;
export const LIST_ITEM_CLASS = 'aui-md-li';

export const RULE_CLASS = 'aui-md-hr border-border my-7 first:mt-0 last:mb-0';

export const TABLE_WRAPPER_CLASS =
  'aui-md-table-wrapper my-4 max-w-full overflow-x-auto first:mt-0 last:mb-0';
export const TABLE_CLASS = 'aui-md-table';
export const TABLE_ROW_CLASS =
  'aui-md-tr border-border-hairline [tbody>&]:border-b [tbody>&:last-child]:border-b-0';
export const TABLE_HEADER_CLASS =
  'aui-md-th text-ui border-border border-b py-2 pr-6 pl-0 text-start font-semibold [[align=center]]:text-center [[align=right]]:text-right';
export const TABLE_CELL_CLASS =
  'aui-md-td text-body py-2.5 pr-6 pl-0 text-start [[align=center]]:text-center [[align=right]]:text-right [[align=right]]:tabular-nums';

export const STRONG_CLASS = 'aui-md-strong font-semibold';
export const INLINE_CODE_CLASS =
  'aui-md-inline-code bg-surface-recessed rounded-sm px-1 py-px font-mono text-code';

/** The body of a code block; its upper edge and corners belong to the header above it. */
export const CODE_BLOCK_CLASS =
  'aui-md-pre bg-surface-recessed mb-4 overflow-x-auto rounded-b-lg border border-t-0 px-4 py-3 font-mono text-code last:mb-0';

/** A code block whose header and body stand in one element, as in the block editor. */
export const CODE_BLOCK_WRAPPER_CLASS = 'my-4 first:mt-0 last:mb-0';

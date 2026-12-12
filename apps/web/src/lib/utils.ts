import { createCn } from 'cn/config';

/**
 * The class merger, told the text roles of the design system (foundations, Typography): without them `text-caption`
 * reads as a colour and one of `text-caption text-muted-foreground` is dropped.
 */
export const cn = createCn({
  extend: {
    theme: {
      text: [
        'micro',
        'caption',
        'ui',
        'body',
        'reading',
        'heading',
        'title',
        'display',
        'mono',
        'code',
      ],
    },
  },
});

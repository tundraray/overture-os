import { createCn } from 'cn/config';

/**
 * The class merger, told the theme's text roles: without them `text-caption`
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

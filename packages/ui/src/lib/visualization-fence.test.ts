import { describe, expect, it } from 'vitest';

import { isClosedFence } from './visualization-fence';

// an open or cut-off fragment never runs as a page.
describe('isClosedFence', () => {
  it.each<[string, string, boolean]>([
    ['open', '```inline-vis\n<svg></svg>\n', false],
    ['closed', '```inline-vis Errors by day\n<svg></svg>\n```', true],
    [
      'closed by four backticks around three',
      '````inline-vis\n<pre>```</pre>\n````',
      true,
    ],
    [
      'four backticks not closed by three',
      '````inline-vis\n<p></p>\n```',
      false,
    ],
    ['only the opening line', '```inline-vis', false],
  ])('%s', (_case, source, closed) => {
    expect(isClosedFence(source)).toBe(closed);
  });
});

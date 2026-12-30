import { describe, expect, it } from 'vitest';

import { thoughtOf } from './thought-of';

// Catches: a thought taken from a line or a sentence still being written, from a code block, or shown with its marks.
describe('thoughtOf', () => {
  it.each<{ name: string; reasoning: string; thought: string | null }>([
    { name: 'nothing written yet', reasoning: '', thought: null },
    {
      name: 'a sentence still being written',
      reasoning: 'I need to look at',
      thought: null,
    },
    {
      name: 'plain prose: the last finished sentence',
      reasoning: 'The user wants logs. I check the\nservice first. Then I',
      thought: 'I check the service first.',
    },
    {
      name: 'a sentence that ends the text',
      reasoning: 'First this. Is the service up?',
      thought: 'Is the service up?',
    },
    {
      name: 'a number that may go on is no end of a sentence',
      reasoning: 'The rate is known. It equals 3.',
      thought: 'The rate is known.',
    },
    {
      name: 'a point inside a number or a file name is no end of a sentence',
      reasoning: 'Compare 3.14 with app.log now. Next',
      thought: 'Compare 3.14 with app.log now.',
    },
    {
      name: 'the last finished heading wins over later sentences',
      reasoning:
        '# Reading the task\nText.\n\n## Checking `app_log` ##\nIt is long. More',
      thought: 'Checking app_log',
    },
    {
      name: 'a Markdown heading still being written is not taken',
      reasoning: 'The logs are clear.\n\n## Checking the metrics.',
      thought: 'The logs are clear.',
    },
    {
      name: 'a line that is bold as a whole is a heading',
      reasoning: '**Reading the task**\n\nText.\n\n**Checking the logs**',
      thought: 'Checking the logs',
    },
    {
      name: 'an open bold line and bold words are no heading',
      reasoning:
        '**All** logs are **clear**\nand short. Next\n\n**Checking the',
      thought: 'All logs are clear and short.',
    },
    {
      name: 'a closed code block is skipped',
      reasoning: 'I run this.\n```sh\n# Install. Now.\n```\nand then',
      thought: 'I run this.',
    },
    {
      name: 'an open code block is skipped',
      reasoning: 'I run this.\n\n```py\n# Load the data.\nprint(1). ',
      thought: 'I run this.',
    },
    {
      name: 'list items are separate, without their marks',
      reasoning:
        'Things to check:\n1. The *old* logs.\n2. The [run](http://a.b/c)',
      thought: 'The old logs.',
    },
    {
      name: 'an underscore or a star inside the text stays',
      reasoning: 'So **2 * 3** calls of read_page fit. ',
      thought: 'So 2 * 3 calls of read_page fit.',
    },
  ])('$name', ({ reasoning, thought }) => {
    expect(thoughtOf(reasoning)).toBe(thought);
  });
});

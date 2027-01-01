import { describe, expect, it } from 'vitest';

import { thoughtOf } from './thought-of';

// Catches: a thought taken from a line or a sentence still being written, from a code block, or shown with its marks.
describe('thoughtOf', () => {
  it.each<{ name: string; reasoning: string; thought: string | null }>([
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
      name: 'the last finished heading wins over later sentences',
      reasoning:
        '# Reading the task\nText.\n\n## Checking `app_log` ##\nIt is long. More',
      thought: 'Checking app_log',
    },
    {
      name: 'an open code block is skipped',
      reasoning: 'I run this.\n\n```py\n# Load the data.\nprint(1). ',
      thought: 'I run this.',
    },
  ])('$name', ({ reasoning, thought }) => {
    expect(thoughtOf(reasoning)).toBe(thought);
  });
});

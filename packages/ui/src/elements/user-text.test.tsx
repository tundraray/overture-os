import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { UserText } from './user-text';

const quote = (text: string) => ['BLOCKQUOTE', text];
const plain = (text: string) => ['P', text];

// The bubble shows runs of «> » lines as a quote and every other line as text with its line breaks.
describe('UserText', () => {
  it.each([
    [
      'a quote on top and a question',
      '> first\n> second\n\nWhy?',
      [quote('first\nsecond'), plain('Why?')],
    ],
    [
      '«>» without a space and «> » inside a line',
      '>a\nb > c',
      [plain('>a\nb > c')],
    ],
  ])('%s', (_, text, expected) => {
    const { container } = render(<UserText text={text} />);

    expect(
      [...container.children].map((piece) => [
        piece.tagName,
        piece.textContent,
      ]),
    ).toEqual(expected);
  });
});

import { TextMessagePartProvider } from '@assistant-ui/react';
import { describe, expect, it } from 'vitest';

import { render, screen, waitFor } from '../../../test-support';

import { MarkdownText } from './markdown-text';

function renderMarkdown(text: string) {
  return render(
    <TextMessagePartProvider text={text}>
      <MarkdownText />
    </TextMessagePartProvider>,
  );
}

describe('MarkdownText link and image policy', () => {
  it('renders a javascript: link as plain text without a link', async () => {
    renderMarkdown('[x](javascript:alert(1))');

    const text = await screen.findByText('x');
    expect(text.closest('a')).toBeNull();
    expect(screen.queryByRole('link', { name: 'x' })).toBeNull();
  });

  it('opens an external link in a new tab without opener or referrer', async () => {
    renderMarkdown('[s](https://example.com)');

    // jsdom drops the leading space of the inline sr-only hint from the accessible name; browsers keep it.
    const link = await screen.findByRole('link', {
      name: /^s ?\(opens in a new tab\)$/,
    });

    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('(opens in a new tab)')).toHaveClass('sr-only');
  });

  it('replaces an image with a new-tab link instead of fetching it', async () => {
    renderMarkdown('![a](https://img.test/a.png)');

    const link = await screen.findByRole('link', {
      name: /^Image: a ?\(opens in a new tab\)$/,
    });

    expect(link).toHaveAttribute('href', 'https://img.test/a.png');
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('shows a placeholder for an image source no link may point at', async () => {
    renderMarkdown('![a](data:image/png;base64,iVBORw0KGgo=)');

    expect(
      await screen.findByText('[Image unavailable: a]'),
    ).toBeInTheDocument();

    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('MarkdownText formulas', () => {
  // Fails when the formula library, loaded by the first formula, never reaches the text already on screen.
  it.each([
    ['inline math', 'The area is $x^2$ here.', '.katex'],
    ['a formula on its own line', '\\[x^2\\]', '.katex-display'],
    ['a math fence', '```math\nx^2\n```', '.katex-display'],
  ])('draws %s with KaTeX', async (_name, text, selector) => {
    const { container } = renderMarkdown(text);

    await waitFor(() =>
      expect(container.querySelector(selector)).not.toBeNull(),
    );
  });
});

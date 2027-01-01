import { TextMessagePartProvider } from '@assistant-ui/react';
import { describe, expect, it, vi } from 'vitest';

import { render, screen } from '../../../test-support';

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

describe('MarkdownText dollar signs', () => {
  // Catches: prices set as a formula, which swallows the words between them.
  it.each(['0,0045 $ against 0,003 $', '$0.5 or $0.3', 'from $5 to $10'])(
    'keeps %s as text',
    async (text) => {
      const { container } = renderMarkdown(text);

      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(container.querySelector('.katex')).toBeNull();
    },
  );

  // Catches: a formula left as its source.
  it.each([
    ['$x^2$', '.katex'],
    ['$$x^2$$', '.katex-display'],
    ['$$\nx^2\n$$', '.katex-display'],
  ])('sets %j as a formula', async (text, selector) => {
    const { container } = renderMarkdown(text);

    await vi.waitFor(() =>
      expect(container.querySelector(selector)).not.toBeNull(),
    );
  });
});

// theming / inline-vis - the host side of a visualization's messages (RTL, the block drawn by the real MarkdownText).
// Design Doc: docs/features/theming/design-inline-vis.md v1.3 (KD-6, KD-9; Security Considerations, Input Validation).
//
// jsdom runs neither the frame's sandbox nor its policy nor its scripts: those were measured in a real browser. Here the
// frame is only a window whose messages the test dispatches with the right `source`.
// Not tested here: which schemes `linkPolicy` calls unsafe one by one (markdown-policy.test.ts), the frame document
// (frame-document.test.ts), the fence rule (fence.test.ts).

import { TextMessagePartProvider } from '@assistant-ui/react';
import { act, render, screen, waitFor, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MarkdownText } from '@/features/chat/content/markdown-text';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { createShellServices } from '@/features/shell/create-shell-services';
import { visualizationLanguages } from './inline-visualization';

const ADDRESS = 'https://evil.example/collect?thread=secret-notes';

/** A `message` event of the page, as the browser delivers a frame's `postMessage`. */
function post(source: Window | null, data: unknown): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, source }));
  });
}

describe('inline visualization — messages of the frame (KD-6, KD-9)', () => {
  // AC-10.x, Security Considerations. Catches: an address opened without the user's confirmation (the page sends
  //   the message by itself and carries conversation data out in the address); a dialog for `javascript:` / `data:` /
  //   `file:`; a message of another window (any page script, another block's frame) treated as this frame's; an
  //   address drawn as a link the user can follow past the dialog.
  it('requires confirmation to open a link from the sandboxed visualization', async () => {
    // Where the browser would go: the links the host clicks, as it built them.
    const followed: { href: string; target: string; rel: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      followed.push({ href: this.href, target: this.target, rel: this.rel });
    });
    const user = userEvent.setup();
    render(
      <ShellServicesContext.Provider value={createShellServices()}>
        <TextMessagePartProvider
          text={'```inline-vis Errors by day\n<svg></svg>\n```'}
        >
          <MarkdownText componentsByLanguage={visualizationLanguages} />
        </TextMessagePartProvider>
        <iframe title="another frame" />
      </ShellServicesContext.Provider>,
    );
    const frame = await screen.findByTitle<HTMLIFrameElement>(
      'Visualization: Errors by day',
    );
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    const other = screen.getByTitle<HTMLIFrameElement>('another frame');
    // The block starts to listen in the effect that follows the frame's first render.
    await act(async () => {});
    const dialog = () => screen.queryByRole('alertdialog');

    // Another window's message, then unsafe addresses of the block's own frame: no dialog
    post(other.contentWindow, { type: 'link', href: ADDRESS });
    post(window, { type: 'link', href: ADDRESS });
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
    ])
      post(frame.contentWindow, { type: 'link', href });
    expect(dialog()).toBeNull();

    // The frame's own http(s) address: the dialog shows it whole as text and opens nothing yet
    post(frame.contentWindow, { type: 'link', href: ADDRESS });
    const shown = await screen.findByRole('alertdialog', {
      name: 'Open an address from the visualization?',
    });
    expect(within(shown).getByText(ADDRESS)).toBeInTheDocument();
    expect(within(shown).queryByRole('link')).toBeNull();
    expect(followed).toEqual([]);

    // «Open»: a new tab without `opener`, once
    await user.click(within(shown).getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(followed).toEqual([
      { href: ADDRESS, target: '_blank', rel: 'noopener noreferrer' },
    ]);
  });
});

describe('inline visualization — the answer’s status (chat-elements KD-7)', () => {
  // AC-11.1, AC-11.2, Invariant 4. Catches: the block reading no status from the markdown's container, so a fence still
  //   written shows its raw code instead of the status line, or a cut-off fence keeps the status line for ever.
  it.each([
    { running: true, statusLine: true },
    { running: false, statusLine: false },
  ])(
    'an unclosed fence while the answer is written: $running → status line $statusLine',
    async ({ running, statusLine }) => {
      render(
        <ShellServicesContext.Provider value={createShellServices()}>
          <TextMessagePartProvider
            text={'```inline-vis Errors by day\n<svg>'}
            isRunning={running}
          >
            <MarkdownText componentsByLanguage={visualizationLanguages} />
          </TextMessagePartProvider>
        </ShellServicesContext.Provider>,
      );
      // The smooth reveal shows the fence after its first frame.
      await screen.findByText(
        statusLine ? 'Drawing a visualization…' : '<svg>',
      );
      expect(screen.queryByRole('status') !== null).toBe(statusLine);
    },
  );
});

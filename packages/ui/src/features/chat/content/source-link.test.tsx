import { TextMessagePartProvider } from '@assistant-ui/react';
import { describe, expect, it } from 'vitest';

import type { ToolSource } from '@overture-os/contracts';

import { AnswerSourcesContext } from '../../../source-link';
import { render, screen } from '../../../test-support';

import { MarkdownText } from './markdown-text';
import { sourcesBefore } from './source-link';

const source = (url: string): ToolSource => ({
  number: 2,
  title: 'Runbook',
  url,
});

function renderAnswer(text: string, sources: readonly ToolSource[] | null) {
  return render(
    <AnswerSourcesContext value={sources}>
      <TextMessagePartProvider text={text}>
        <MarkdownText />
      </TextMessagePartProvider>
    </AnswerSourcesContext>,
  );
}

const WEB = [source('https://wiki.test/runbook')];

// chat-elements AC-04.3, NFR-01, DD §FR-04: which `[n]` becomes a mark, and which address may open from the conversation.
describe('source marks in an answer', () => {
  it.each([
    ['a number in text', 'Restart it [2].', WEB, 'link'],
    ['a number in inline code', 'Write `[2]` here.', WEB, 'text'],
    ['a number in a code block', '```\nlist[2]\n```', WEB, 'text'],
    ['a number in a link', '[see [2]](https://other.test)', WEB, 'text'],
    ['a footnote', 'Restart it [^2].', WEB, 'text'],
    ['a number with no source', 'Restart it [3].', WEB, 'text'],
    ['a text without sources', 'Restart it [2].', null, 'text'],
    [
      'a javascript: address',
      'Restart it [2].',
      [source('javascript:alert(1)')],
      'button',
    ],
    [
      'a data: address',
      'Restart it [2].',
      [source('data:text/html,x')],
      'button',
    ],
    [
      'a mailto: address',
      'Restart it [2].',
      [source('mailto:a@b.test')],
      'button',
    ],
    [
      'an address that is no URL',
      'Restart it [2].',
      [source('wiki/runbook')],
      'button',
    ],
  ] as const)('%s → %s', async (_, text, sources, expected) => {
    renderAnswer(text, sources);

    await screen.findByText(/Restart|Write|list|see/);
    const link = screen.queryByRole('link', { name: /^Source 2: Runbook/ });
    const button = screen.queryByRole('button', {
      name: /^Source 2: Runbook/,
    });
    expect({ link: link !== null, button: button !== null }).toEqual({
      link: expected === 'link',
      button: expected === 'button',
    });
    if (link !== null) {
      expect(link).toHaveAttribute('href', 'https://wiki.test/runbook');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });
});

const sourcePart = (callId: string, number: number) => ({
  type: 'source',
  id: `${callId}:${number}`,
  url: `https://wiki.test/${callId}/${number}`,
  title: `${callId} ${number}`,
  callId,
  number,
});

// chat-aui-model DC-4, AC-06.3: `[n]` of a text leads to the nearest source numbered n that stands before the text.
describe('sourcesBefore', () => {
  const parts = [
    { type: 'text', id: 'seq-1' },
    sourcePart('c1', 1),
    sourcePart('c1', 2),
    { type: 'text', id: 'seq-3' },
    sourcePart('c2', 1),
    { type: 'text', id: 'seq-5' },
  ];
  it.each([
    ['a source after the text is not taken', 'seq-3', ['c1 1', 'c1 2']],
    [
      'the nearest source of a number replaces an earlier one',
      'seq-5',
      ['c2 1', 'c1 2'],
    ],
  ] as const)('%s', (_, textId, titles) => {
    expect(sourcesBefore(parts, textId).map((source) => source.title)).toEqual(
      titles,
    );
  });
});

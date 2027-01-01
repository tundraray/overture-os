import preview from '#.storybook/preview';

import type { ToolSource } from '@overture-os/contracts';

import { AnswerSourcesContext, SourceChips } from '@ui/elements/source-link';
import { DocumentMarkdown } from '@ui/features/chat/content/document-markdown';

const SOURCES: ToolSource[] = [
  {
    number: 1,
    title: 'Payment gateway timeouts',
    url: 'https://wiki.example.com/pay/timeouts',
  },
  { number: 2, title: '', url: 'https://wiki.example.com/oncall' },
  { number: 3, title: 'Incident export', url: 'file:///exports/incidents.csv' },
  {
    number: 4,
    title:
      'A very long title of a runbook that does not fit into a chip of two hundred pixels and is cut at the end',
    url: 'https://wiki.example.com/runbooks/payments/gateway/latency-and-timeouts',
  },
];

const ANSWER =
  'The service fails by timeout [1], and the duty engineer is paged [2]. The export holds the hours [3][4]. A list like [1, 3], a footnote [^1], `[1]` in code and a number without a source [9] stay text.';

function Answer() {
  return (
    <AnswerSourcesContext value={SOURCES}>
      <DocumentMarkdown text={ANSWER} />
    </AnswerSourcesContext>
  );
}

const meta = preview.meta({
  title: 'Blocks/Answer content/Source link',
  parameters: {
    docs: {
      description: {
        component: [
          'A page or a document an MCP server referred to in the result of a call. The agent puts its number after a statement: a mark in the text, a chip in the details of the call that returned it. Both lead to one card with the title and the address.',
          '',
          '**When not to use.** A state of a record is a state badge; a link to a conversation, document or task inside the product is a mention pill; do not draw numbers as superscript footnotes.',
          '',
          '**Text**',
          '- The title and address are shown as the server gave them: no markup, no translation. Without a title the address stands in its place.',
          '- Only `[n]` of digits outside code becomes a mark, and only when the turn has a source with that number; one source may be marked many times.',
          '- An address that is not `http://` or `https://` opens nothing: the card shows it as text and says it cannot be opened.',
          '',
          '**Keyboard and focus**',
          '- A web source is a link, any other a button that shows the card.',
          '- Tab goes through the marks in text order, then through the chips of a call in number order.',
          '- Focus shows the card at once; Enter opens the source; Esc hides the card and focus stays on the mark. The card takes no focus.',
          '- Hover shows the card after the tooltip delay; leaving both the mark and the card hides it.',
          '- On touch the first tap shows the card, its title opens the source, a tap outside hides it.',
          '',
          '**Announced**',
          '- The name is "Source {n}: {title}", plus "opens in a new tab" for a link; the card is the description, read after the name.',
          '- A source is told apart by its backing and number, not by colour.',
        ].join('\n'),
      },
    },
  },
});

export const MarksInAnswer = meta.story({ render: () => <Answer /> });

export const CardOfMark = meta.story({
  render: () => <Answer />,
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText('1', { selector: '[aria-hidden]' });
    await userEvent.tab();
  },
});

export const ChipsOfCall = meta.story({
  render: () => <SourceChips sources={SOURCES} />,
});

export const CardOfUnopenableAddress = meta.story({
  render: () => <SourceChips sources={SOURCES.slice(2, 3)} />,
  play: async ({ userEvent }) => {
    await userEvent.tab();
  },
});

export const Narrow = meta.story({
  render: () => <SourceChips sources={SOURCES} />,
  globals: { viewport: { value: 'mobile2' } },
});

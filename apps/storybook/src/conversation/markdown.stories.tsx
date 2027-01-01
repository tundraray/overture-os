import preview from '#.storybook/preview';

import { DocumentMarkdown } from '@ui/features/chat/content/document-markdown';

const meta = preview.meta({
  title: 'Blocks/Answer content/Markdown',
  component: DocumentMarkdown,
  args: {
    text: [
      '## Cause of the timeout',
      '',
      'The payment gateway answered in **31 seconds**, and the checkout waits for `30`.',
      '',
      '> Every slow request came after the release.',
      '',
      '1. Raise the timeout.',
      '2. Add an alert.',
      '',
      '- logs',
      '- traces',
      '',
      '---',
      '',
      '| Hour | Requests | Failed |',
      '| --- | ---: | ---: |',
      '| 02:00 | 1 204 | 31 |',
      '| 03:00 | 980 | 2 |',
    ].join('\n'),
  },
  parameters: {
    docs: {
      description: {
        component: [
          'The Markdown of an answer, a document and a file: one look for all three.',
          '',
          '- HTML in the text is never run; it reads as text.',
          '- A link with an unsafe address is plain text.',
          '- A code block has its language and "Copy"; a table that does not fit scrolls sideways inside its own box.',
        ].join('\n'),
      },
    },
  },
});

export const Blocks = meta.story();

export const Code = meta.story({
  args: {
    text: [
      'The setting to change:',
      '',
      '```ts',
      'export const client = createClient({',
      '  timeoutMs: 45_000, // was 30 seconds',
      '});',
      '```',
    ].join('\n'),
  },
});

export const WideTable = meta.story({
  args: {
    text: [
      '| Service | Region | Release | Requests | Failed | Slowest answer | Owner |',
      '| --- | --- | --- | ---: | ---: | ---: | --- |',
      '| payment-gateway | eu-central-1 | 2026.10.3 | 124 908 | 1 204 | 31 400 ms | Payments team |',
    ].join('\n'),
  },
  globals: { viewport: { value: 'mobile2' } },
});

export const Formulas = meta.story({
  args: {
    text: 'The share of failed requests is $p = f / n$:\n\n$$p = \\frac{31}{1204} \\approx 2.6\\%$$',
  },
});

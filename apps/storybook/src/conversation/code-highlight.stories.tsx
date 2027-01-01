import preview from '#.storybook/preview';

import { HighlightedCode } from '@ui/elements/code-highlight';
import { CODE_BLOCK_CLASS } from '@ui/lib';

const meta = preview.meta({
  title: 'Blocks/Answer content/Code highlight',
  component: HighlightedCode,
  args: {
    language: 'ts',
    code: "// The checkout waits this long\nconst timeoutMs = 45_000;\nexport async function pay(order: Order) {\n  return client.post('/pay', order, { timeoutMs });\n}",
  },
  decorators: [
    (Story) => (
      <pre className={CODE_BLOCK_CLASS}>
        <code>
          <Story />
        </code>
      </pre>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'The colours of a code block, read per mode; the text is built from tokens, never set as HTML.',
          '',
          '- Until the grammar loads, and for a language the highlighter does not know, the code is plain text: nothing the reader needs is lost.',
          '- Light colours that fall under 4.5:1 on the block background are darkened.',
        ].join('\n'),
      },
    },
  },
});

export const TypeScript = meta.story();

export const Json = meta.story({
  args: {
    language: 'json',
    code: '{\n  "timeoutMs": 45000,\n  "retry": false,\n  "region": "eu-central-1"\n}',
  },
});

export const UnknownLanguage = meta.story({
  args: {
    language: 'runbook',
    code: 'WHEN the gateway is slow\nTHEN page the on-call engineer',
  },
});

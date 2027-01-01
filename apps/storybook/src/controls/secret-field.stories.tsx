import preview from '#.storybook/preview';
import { useState } from 'react';

import { SecretField, type SecretFieldProps } from '@/components/secret-field';
import { TokenField } from '@ui/elements/token-field';

type DemoProps = Partial<
  Pick<SecretFieldProps, 'isSet' | 'lastFour' | 'error' | 'hint'>
> & { initial?: string };

function Demo({ isSet = true, initial, error, ...rest }: DemoProps) {
  const [value, setValue] = useState(initial);
  return (
    <div className="max-w-sm">
      <SecretField
        id="client-secret"
        label="Client secret"
        isSet={isSet}
        value={value}
        onChange={setValue}
        error={error}
        {...rest}
      />
    </div>
  );
}

function Token() {
  const [value, setValue] = useState('');
  return (
    <div className="max-w-sm">
      <TokenField
        id="personal-token"
        label="Personal token"
        hint="Only tracker sees the token, not the agent or the conversation."
        placeholder="Paste the token"
        value={value}
        onChange={setValue}
        onEnter={() => setValue('')}
      />
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Fields/Secret field',
  parameters: {
    docs: {
      description: {
        component: [
          'A form field for a secret, a key or a token, that the platform keeps and shows to nobody after saving: it can only be set or replaced. A record with one secret uses "Set" and "Replace"; a user\'s own token for an MCP server uses the "Token" variant.',
          '**States.** Not set: an empty field, checked on save like any other. Set: the badge "Set", the last four characters if the server returns them, and "Replace"; the value is neither on the screen nor in the page. Replacing: an empty focused field and "Cancel replacement", which returns to "Set" unchanged. In a form with other fields an empty replacement keeps the old secret; a form of this one field cannot be saved while it is empty.',
          '**Token.** No badge, no "Replace" and no button that shows the value: a token is pasted, not typed, and its characters never appear. A hint under the field says who will see it. Enter sends the block the field stands in, a row\'s form or a card, never the conversation; the field empties at that moment whatever the outcome, and after a refusal the token is pasted again. What was typed and not sent is lost on leaving the page.',
          '**Text.** The placeholder of a replacement is "New value", of a token "Paste the token". A secret never gets into a tooltip, a notice, a tab title, an announcement or an error, nor into the draft of a message, the feed, the history or a request to a model. The browser and password managers neither fill nor save it, and spelling is not checked.',
          '**Accessibility.** The field hides what is typed and has a label. "Show the typed value" is a button with `aria-pressed` and shows only what was typed now. "Set" is read with the label of the field, with the ending where there is one. "Replace" is named "Replace: {label}" and moves focus to the field; cancelling returns focus to "Replace". A token\'s accessible name contains its visible label, its hint describes it, an error is `aria-invalid` with the text as description; emptying after sending is not announced, the block announces the outcome.',
        ].join('\n\n'),
      },
    },
  },
});

export const NotSet = meta.story({
  render: () => <Demo isSet={false} initial="" />,
});
export const AlreadySet = meta.story({ render: () => <Demo /> });
export const SetWithEnding = meta.story({
  render: () => <Demo lastFour="x9Qz" />,
});
export const Replacing = meta.story({
  render: () => <Demo initial="sk-new-value" />,
});
export const Shown = meta.story({
  render: () => <Demo initial="sk-new-value" />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { pressed: false }));
  },
});
export const Invalid = meta.story({
  render: () => (
    <Demo isSet={false} initial="abc" error="The key is too short." />
  ),
});
export const TokenVariant = meta.story({ render: () => <Token /> });

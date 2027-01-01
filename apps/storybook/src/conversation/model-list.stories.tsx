import preview from '#.storybook/preview';
import { useState } from 'react';
import { fn } from 'storybook/test';

import { ModelFieldList } from '@ui/elements/model-list';
import type { ModelListRow } from '@ui/lib';

const row = (
  model: string,
  name: string,
  unavailable: string | null = null,
): ModelListRow => ({ model, name, detail: null, unavailable });

const FEW = [
  row('anthropic/claude-sonnet-4-5', 'Sonnet 4.5'),
  row('anthropic/claude-haiku-4-5', 'Haiku 4.5'),
  row('google/gemini-2.5-flash', 'Gemini 2.5 Flash'),
  row('google/gemma-3', 'Gemma 3', 'no tools'),
];

const MANY = [
  ...FEW,
  row('anthropic/claude-opus-4-5', 'Opus 4.5'),
  row('openai/gpt-5', 'GPT-5'),
  row('openai/gpt-5-mini', 'GPT-5 mini'),
  row('openai/gpt-5-nano', 'GPT-5 nano'),
  row('mistral/mistral-large', 'Mistral Large'),
  row('mistral/codestral', 'Codestral'),
];

const meta = preview.meta({
  title: 'Blocks/Chat composer/Model list',
  parameters: {
    docs: {
      description: {
        component: [
          'The list a person chooses a model from in the "Model" field of the panel and editor forms.',
          '',
          "**When to use.** A model in a form; the conversation's own model has the model picker. Not the command palette, which is a window over the screen, and not a plain select, which cannot search.",
          '',
          '**Rules**',
          '- Up to eight models: a short list with the provider on the right. From the ninth, a search field on top and groups by provider; the pinned row counts neither way.',
          '- Groups stand by provider, rows by name; unavailable rows stand last. A chosen model that cannot be chosen stands first, checked and unavailable, and does not block saving the form.',
          '- The search filters by name or ID after each character, ignoring case and the two Cyrillic forms of "e". While it holds text the pinned row is hidden and the first match is highlighted.',
          '- Names and IDs are shown as in the catalogue, a well-known provider as it writes its own name; none is translated. The reason of an unavailable row is two or three words, lower case, without a period.',
          '- With nothing to choose from the field is disabled and the screen says why.',
          '',
          '**Keyboard and focus**',
          '- With search, focus stays in the field; without it, it stands on the checked row or the first.',
          '- ↑ / ↓ walk the rows in a circle, unavailable ones too; Home / End go to the first and last; Enter chooses; Esc closes back to the field.',
          '- A choice closes the list and the form button saves it.',
          '',
          '**Announced**',
          '- With search the field is a `combobox` with `aria-expanded` and `aria-controls`, the list a `listbox`, a group a `group` named by the provider, a row an `option` with `aria-selected`; the highlighted row is named by `aria-activedescendant`. Without search rows are `option` too.',
          '- A row is named "{model}, {provider}", an unavailable one then ", {reason}", with `aria-disabled`.',
          '- After a pause in typing, politely and once per query: the number of models found, or that nothing was found.',
        ].join('\n'),
      },
    },
  },
});

type FieldProps = {
  rows?: readonly ModelListRow[];
  initial?: string | null;
  state?: 'loading' | 'error' | 'ready';
  disabled?: boolean;
  invalid?: boolean;
};

function Field({
  rows = FEW,
  initial = null,
  state = 'ready',
  disabled = false,
  invalid = false,
}: FieldProps) {
  const [selected, setSelected] = useState(initial);

  return (
    <div className="flex w-80 flex-col gap-1">
      <label htmlFor="model" className="text-caption font-medium">
        Model
      </label>
      <ModelFieldList
        id="model"
        rows={rows}
        selected={selected}
        pinned={{ label: 'Default model · Haiku 4.5' }}
        onSelect={setSelected}
        state={state}
        onRetry={fn()}
        disabled={disabled}
        invalid={invalid}
        describedBy={undefined}
      />
    </div>
  );
}

export const Field8OrFewer = meta.story({ render: () => <Field /> });

export const FieldOpenWithSearch = meta.story({
  render: () => <Field rows={MANY} initial="anthropic/claude-sonnet-4-5" />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox'));
  },
});

export const FieldNothingFound = meta.story({
  render: () => <Field rows={MANY} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox'));
    await userEvent.keyboard('zzz');
  },
});

export const FieldUnavailableChosen = meta.story({
  render: () => <Field initial="google/gemma-3" />,
});
export const FieldLoading = meta.story({
  render: () => <Field state="loading" />,
});
export const FieldLoadFailed = meta.story({
  render: () => <Field state="error" />,
});
export const FieldDisabled = meta.story({ render: () => <Field disabled /> });
export const FieldInvalid = meta.story({ render: () => <Field invalid /> });

export const Narrow = meta.story({
  render: () => <Field rows={MANY} />,
  globals: { viewport: { value: 'mobile2' } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox'));
  },
});

import preview from '#.storybook/preview';
import { useState } from 'react';
import { fn, screen } from 'storybook/test';

import type { ModelChoice, MyModel, MyModels } from '@overture-os/contracts';
import { PLAIN_MY_MODEL } from '@overture-os/contracts/testing';

import { ChatModelMenu } from '@ui/elements/model-picker';

import { openByButton } from './open-by-button';

const model = (overrides: Partial<MyModel> & Pick<MyModel, 'model' | 'name'>) =>
  ({
    ...PLAIN_MY_MODEL,
    unavailableReason: null,
    spentUsd: 0,
    quotaUsd: null,
    remainingUsd: null,
    exhausted: false,
    ...overrides,
  }) satisfies MyModel;

const SONNET = model({
  model: 'anthropic/claude-sonnet-4-5',
  name: 'Sonnet 4.5',
  description: 'For most tasks',
  main: true,
  reasoningLevels: ['low', 'medium', 'high'],
});

const MODELS = [
  SONNET,
  model({
    model: 'anthropic/claude-haiku-4-5',
    name: 'Haiku 4.5',
    description: 'Fast and cheap, for simple questions and short answers',
    main: true,
  }),
  model({
    model: 'anthropic/claude-opus-4-5',
    name: 'Opus 4.5',
    main: true,
    quotaUsd: 20,
    spentUsd: 20,
    remainingUsd: 0,
    exhausted: true,
  }),
  model({ model: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash' }),
] satisfies MyModels['models'];

const MANY = [
  ...MODELS,
  model({ model: 'google/gemini-2.5-pro', name: 'Gemini 2.5 Pro' }),
  model({ model: 'openai/gpt-5', name: 'GPT-5' }),
  model({ model: 'openai/gpt-5-mini', name: 'GPT-5 mini' }),
  model({ model: 'mistral/mistral-large', name: 'Mistral Large' }),
  model({ model: 'mistral/codestral', name: 'Codestral' }),
] satisfies MyModels['models'];

const CHOICE: ModelChoice = { model: SONNET.model, reasoning: 'medium' };

const meta = preview.meta({
  title: 'Blocks/Chat composer/Model picker',
  parameters: {
    docs: {
      description: {
        component: [
          'The button under the message field that shows the model and reasoning depth of the next answer and opens the menu that changes them. The choice holds for the whole conversation and is saved at once, without "Save".',
          '',
          "**When to use.** The conversation's own model, of the main agent or the trainer. A form uses the model list field instead, saved by the form's button. It is a menu, not that field, because the person has to see why yesterday's model is unavailable today.",
          '',
          '**Rules**',
          '- The main models stand on top under "Recommended" with a one-line description, whose full text is the tooltip; under them every model by provider, the main ones among them. Rows go by name, unavailable ones last, with a short reason of two or three words without a period. The conversation\'s model that stopped working stands first and nowhere else, checked, and the button gets a warning.',
          '- Without main models there is no "Recommended"; when every model is main there is no "All models". The provider of the chosen model that is not main names it in its row.',
          '- From the ninth model a search stands on top. It looks through every model by name, ID and provider, ignoring case and the two Cyrillic forms of "e"; the found ones are grouped by provider.',
          '- "Reasoning depth" shows only for a reasoning model.',
          '- A new model that lacks the current depth takes its recommended level. The top level is marked as the most expensive.',
          '- While the agent writes, the menu says the running answer stays on the previous model. A refusal shows under the part where the choice was made.',
          '- In a new conversation the choice goes with the first message.',
          '- With nothing to choose the button stays focusable with `aria-disabled` and its tooltip says why.',
          '- Names, descriptions and providers are not translated; a well-known provider is written as it writes itself. Depth words agree with the word "depth": capitalised in the menu, lower case on the button.',
          '',
          '**Keyboard and focus**',
          '- Click, Enter, Space and ↑ open the menu; focus goes to the search field, if any, else to the first item.',
          '- ↑ / ↓ walk items, unavailable ones too; Enter and Space choose; hover, click, Enter and → open a submenu; ← and Esc close it and return to its item; Esc in the menu returns to the button.',
          '- In "Reasoning depth" focus opens on the checked level. While a query is typed the first found model is highlighted and Enter chooses it.',
          '- A choice, once saved, closes the menu and puts the focus in the message field; any other close returns it to the button. After a refusal the menu stays open.',
          '',
          '**Announced**',
          '- The button has `aria-haspopup` and `aria-expanded` and is named "Conversation model: {model}", with the depth for a reasoning model and "not working" for a broken one.',
          '- Models and levels are `menuitemradio` with `aria-checked`; a description is the item\'s description; a level is named with its marks ("Medium, recommended").',
          '- "Reasoning depth: {depth}" and a provider (with the chosen model when it is there) are items with a submenu.',
          '- The line about the running answer and the trainer hint are the description of the menu; a refusal is an alert, once.',
          '- The reason is a word and the choice a check mark, never colour alone.',
        ].join('\n'),
      },
    },
  },
});

type PickerProps = {
  status?: 'loading' | 'ready' | 'error';
  models?: MyModels['models'];
  initial?: ModelChoice | null;
  fresh?: boolean;
  running?: boolean;
  trainer?: boolean;
  refuse?: boolean;
  slow?: boolean;
};

function Picker({
  status = 'ready',
  models = MODELS,
  initial = CHOICE,
  fresh = false,
  running = false,
  trainer = false,
  refuse = false,
  slow = false,
}: PickerProps) {
  const [value, setValue] = useState(initial);

  const data =
    status === 'ready'
      ? { month: '2026-10', models, startModel: SONNET.model }
      : undefined;

  const choose = (choice: ModelChoice): Promise<void> => {
    if (refuse) return Promise.reject(new Error('quota'));
    if (slow) return new Promise(() => undefined);

    setValue(choice);
    return Promise.resolve();
  };

  return (
    <div className="flex min-h-96 items-end justify-end p-4">
      <ChatModelMenu
        list={{ status, data, reload: fn() }}
        fresh={fresh}
        value={value}
        running={running}
        trainer={trainer}
        onChoose={choose}
        focusField={fn()}
        failureText={() => 'Could not choose: the quota is used up'}
      />
    </div>
  );
}

export const Closed = meta.story({ render: () => <Picker /> });
export const Open = meta.story({
  play: openByButton,
  render: () => <Picker />,
});

export const DepthOpen = meta.story({
  render: () => <Picker />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
    await userEvent.keyboard('{End}{ArrowRight}');
  },
});

export const ProviderOpen = meta.story({
  render: () => <Picker />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));

    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Google' }),
    );
  },
});

export const ManyModels = meta.story({
  play: openByButton,
  render: () => <Picker models={MANY} />,
});

export const Found = meta.story({
  render: () => <Picker models={MANY} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
    await userEvent.keyboard('mistral');
  },
});

export const AgentWriting = meta.story({
  play: openByButton,
  render: () => <Picker running />,
});

export const Trainer = meta.story({
  play: openByButton,
  render: () => <Picker trainer />,
});

export const Refused = meta.story({
  render: () => <Picker refuse />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
    await userEvent.keyboard('{Home}{Enter}');
  },
});

export const Saving = meta.story({
  render: () => <Picker slow />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
    await userEvent.keyboard('{Home}{Enter}');
  },
});

export const ModelNotWorking = meta.story({
  play: openByButton,
  render: () => (
    <Picker initial={{ model: 'openai/gpt-4', reasoning: 'off' }} />
  ),
});

export const NothingToChoose = meta.story({
  render: () => <Picker models={[]} />,
});

/** Without a main model only the providers stand in the menu. */
export const NoMainModels = meta.story({
  play: openByButton,
  render: () => (
    <Picker models={MODELS.map((item) => ({ ...item, main: false }))} />
  ),
});

export const NewConversation = meta.story({
  play: openByButton,
  render: () => <Picker fresh initial={null} />,
});

export const ListFailed = meta.story({
  play: openByButton,
  render: () => <Picker status="error" />,
});

export const Loading = meta.story({
  render: () => <Picker status="loading" />,
});

export const Narrow = meta.story({
  play: openByButton,
  render: () => <Picker running />,
  globals: { viewport: { value: 'mobile2' } },
});

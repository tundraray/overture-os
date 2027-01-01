import preview from '#.storybook/preview';
import { useState } from 'react';

import type { CliChoice, CliModel } from '@overture-os/contracts';

import { CliModelMenu } from '@ui/elements/cli-model-menu';

import { openByButton } from './open-by-button';

const MODELS: CliModel[] = [
  {
    id: 'gpt-5-codex',
    name: 'GPT-5 Codex',
    efforts: ['low', 'medium', 'high'],
  },
  { id: 'gpt-5-mini', name: 'GPT-5 mini', efforts: [] },
];

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI model menu',
  parameters: {
    docs: {
      description: {
        component: [
          "The model menu of a conversation with Codex or Claude Code. The program's own settings come first and are checked by default, then the models it reported, in one list: no providers, no unavailable models and no cost mark.",
          '',
          '- "Reasoning depth" shows for a model with levels; its first level is again "as set in the program". A new model drops the level.',
          '- The line at the bottom says who pays and that a change works from the next answer; it is the description of the menu.',
          '- When the program reported no models, only its own settings can be chosen.',
          '- Keyboard and focus are those of the model picker, but a choice leaves the menu open.',
        ].join('\n'),
      },
    },
  },
});

type MenuProps = { models?: CliModel[]; initial?: CliChoice };

function Menu({
  models = MODELS,
  initial = { model: null, effort: null },
}: MenuProps) {
  const [value, setValue] = useState(initial);

  return (
    <div className="flex min-h-72 items-end justify-end p-4">
      <CliModelMenu
        cli="Codex"
        models={models}
        value={value}
        onChoose={setValue}
      />
    </div>
  );
}

export const AsSet = meta.story({ play: openByButton, render: () => <Menu /> });

export const ModelWithDepth = meta.story({
  play: openByButton,
  render: () => <Menu initial={{ model: 'gpt-5-codex', effort: 'high' }} />,
});

export const NoModelsReported = meta.story({
  play: openByButton,
  render: () => <Menu models={[]} />,
});

import preview from '#.storybook/preview';
import { useState } from 'react';
import { screen } from 'storybook/test';

import { fixtureId } from '@overture-os/contracts/testing';

import {
  AgentsField,
  type FieldCandidates,
} from '@ui/features/library/agent-fields';

import { AGENT, libraryHandler, LibraryParts, SKILL } from './data';

const skill = (n: number, name: string, plugin?: string) => ({
  id: fixtureId(n),
  name: plugin === undefined ? name : `${plugin}:${name}`,
  description: 'When the step needs it',
  plugin:
    plugin === undefined
      ? null
      : { id: fixtureId(20), name: plugin, key: null },
  mine: plugin === undefined,
  author: null,
  builtinKey: null,
  kind: 'skill' as const,
  active: true,
  enabled: true,
});

const SKILLS = [
  { ...SKILL },
  skill(60, 'Write a postmortem'),
  skill(61, 'Read the logs', 'sre-tools'),
  skill(62, 'Answer a customer'),
  skill(63, 'Check a release'),
  skill(64, 'Plan a shift'),
];

const CANDIDATES: FieldCandidates = {
  rows: [AGENT, ...SKILLS],
  plugin: null,
};

function Demo({ initial, error }: { initial: string[]; error?: string }) {
  const [chosen, setChosen] = useState(initial);
  return (
    <LibraryParts width="max-w-120">
      <div className="min-h-96">
        <AgentsField
          id="skills"
          kind="skill"
          recordId={null}
          candidates={CANDIDATES}
          chosen={chosen}
          error={error}
          onChange={setChosen}
        />
      </div>
    </LibraryParts>
  );
}

const meta = preview.meta({
  title: 'Blocks/Library/Skill picker',
  component: AgentsField,
  args: {
    id: 'skills',
    kind: 'skill',
    recordId: null,
    candidates: CANDIDATES,
    chosen: [],
    error: undefined,
    onChange: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component: [
          'The field "Skills" of an agent: up to five skills whose instructions stand at the start of every run. The agent finds the others by their descriptions, so they are not picked here. The order of the chips is the order the agent gets the instructions in. Candidates are the author’s own skills, those of turned-on plugins and the built-in ones; a plugin’s agent gets only its plugin’s and the built-in ones.',
          'A skill that was deleted or whose plugin is off stays as a chip "skill unavailable": it can be removed, not brought back. A deep agent has no form, so the same field stands in a dialog on its page.',
          'Keyboard: the search field is named by the field’s label; a chosen candidate picked again is taken off; a chip’s button is "Remove: {name}". At five the search field is unavailable (aria-disabled) with the reason under it, and chips are still removed.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
  render: () => <Demo initial={[SKILL.id, fixtureId(61)]} />,
});

export const Chosen = meta.story();

export const Empty = meta.story({ render: () => <Demo initial={[]} /> });

export const Search = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(await screen.findByRole('combobox'));
  },
});

export const AtTheLimit = meta.story({
  render: () => (
    <Demo initial={SKILLS.slice(0, 5).map((candidate) => candidate.id)} />
  ),
});

export const UnavailableSkill = meta.story({
  render: () => <Demo initial={[SKILL.id, fixtureId(99)]} />,
});

export const Refused = meta.story({
  render: () => (
    <Demo initial={[SKILL.id]} error="You can no longer see this skill." />
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});

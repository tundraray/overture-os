import preview from '#.storybook/preview';

import { fixtureId } from '@overture-os/contracts/testing';

import { WebShell } from '../environments';
import { choicesHandler } from '../testing/library-choices';
import { BORIS } from '../testing/people';
import { text } from '../testing/play';

import {
  button,
  detailOf,
  libraryHandler,
  recordReads,
  SKILL,
  SKILL_CONTENT,
} from './data';

const SAVED = detailOf(SKILL);

const AT_THE_LIMIT = detailOf(SKILL, {
  content: {
    ...SKILL_CONTENT,
    parts: Array.from({ length: 10 }, (_, index) => ({
      name: `Part ${index + 1}`,
      description: 'When the step needs it',
      text: 'The text of the part.',
    })),
    scripts: [],
  },
});

const FOR_READING = detailOf({
  ...SKILL,
  id: fixtureId(53),
  mine: false,
  author: BORIS,
  plugin: { id: fixtureId(20), name: 'sre-tools', key: null },
  canEdit: false,
  canShare: false,
  canDelete: false,
});

const meta = preview.meta({
  title: 'Blocks/Library/Skill record',
  render: () => <WebShell path={`/library/${SKILL.id}`} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'A skill is a written procedure: a name, "when to use", the main instruction, parts the model reads on demand and scripts it calls after reading. It lives beside agents and takes their ways: copy, versions, deletion, plugins. The editor and the reading page are what differ; everything else works as for an agent.',
          'The model decides by "When to use" whether to read the skill; "Agents pick it up themselves" stands right after it. A card’s menu has no "Refine in chat", and "Use in chat" puts the skill’s chip into the message field. An agent that lists a deleted skill keeps the chip "skill unavailable".',
          'Text: the skill’s texts are the author’s, not translated or cut in the middle, with their line breaks. A counter reads "{typed} / {limit}"; text past the limit can be typed and is refused on save.',
          'Keyboard and screen reader: h1 is the name or "New skill". The auto switch is named by its label and described by its hint. A part is a fieldset "Part {N}: {name}" with "Remove the part: {name}"; "Add a part" moves focus to the new part’s name, removing moves it to the previous one or to "Add a part". At the limit "Add a part" stays focusable and says why. A counter is said only when the limit is crossed. The reading page is a description list.',
        ].join('\n\n'),
      },
    },
  },
  ...recordReads(SAVED),
});

export const Editor = meta.story();

export const NewSkill = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path="/library/new/skill" />,
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler(), choicesHandler);
  },
});

export const PartErrors = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(await button(text('library.skillFields.addPart')));
    await userEvent.click(await button(text('library.editor.panel.save')));
  },
});

export const PartLimit = meta.story({
  tags: ['!autodocs'],
  ...recordReads(AT_THE_LIMIT),
});

export const ScriptUnderEdit = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(
      await button(
        text('library.scripts.editNamed', { name: 'count_errors_by_service' }),
      ),
    );
  },
});

export const ReadFromAPlugin = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={`/library/${FOR_READING.id}`} />,
  ...recordReads(FOR_READING),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});

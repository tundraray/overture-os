import preview from '#.storybook/preview';
import { useState } from 'react';
import { screen } from 'storybook/test';

import type { Script, SkillScript } from '@overture-os/contracts';

import { AgentScripts, SkillScripts } from '@ui/features/library/agent-script';
import { asScript } from '@ui/features/library/script-view';
import { text } from '../testing/play';

import { LibraryParts, SCRIPTS, SKILL_CONTENT } from './data';

function Card({
  initial = SCRIPTS,
  save,
}: {
  initial?: Script[];
  save?: () => Promise<void>;
}) {
  const [scripts, setScripts] = useState(initial);
  return (
    <LibraryParts>
      <AgentScripts
        scripts={scripts}
        edit={{
          subagents: ['Analyst', 'Gather'],
          onSave: async (next) => {
            await save?.();
            setScripts(next);
          },
          onReread: () => Promise.resolve(),
          onFormOpen: () => undefined,
          onDeleteOpen: () => undefined,
        }}
      />
    </LibraryParts>
  );
}

function InSkill() {
  const [scripts, setScripts] = useState<SkillScript[]>(SKILL_CONTENT.scripts);
  return (
    <LibraryParts>
      <SkillScripts
        scripts={scripts}
        onChange={setScripts}
        onFormOpen={() => undefined}
      />
    </LibraryParts>
  );
}

const button = (name: string) => screen.findByRole('button', { name });

type Play = {
  userEvent: {
    click: (element: Element) => Promise<void>;
    clear: (element: Element) => Promise<void>;
    type: (element: Element, text: string) => Promise<void>;
  };
};

const edit = async ({ userEvent }: Play) => {
  await userEvent.click(
    await button(
      text('library.scripts.editNamed', { name: 'count_errors_by_service' }),
    ),
  );
};

const meta = preview.meta({
  title: 'Blocks/Library/Agent script',
  component: AgentScripts,
  args: { scripts: SCRIPTS },
  render: () => <Card />,
  parameters: {
    docs: {
      description: {
        component: [
          'A saved script of a deep agent or a skill: code the agent, its subagent or the model that read the skill calls as its own tool. The component shows it to read, becomes a form when the author edits it, and shows its change after training. Only who edits the agent has "Edit" and "Delete". In a skill the script has no "Who calls it": "Done" and "Delete" change only the skill’s unsaved form, without a confirmation, and the version is made by the editor’s save.',
          'Text: the name, the code, the schemas and the field names are not translated and are not cut in the form. The description and the schemas are shown as the author wrote them. Every input field is required, so none is marked optional.',
          'Forms: one form is open at a time and focus goes to "Name". A schema that is not JSON or not a list of fields is found by the form, the request is not sent and focus goes to that field; the server refuses the rest, and what was typed stays. A record changed meanwhile offers "Reload". After a save "Saved" shows under the script and focus returns to its "Edit". While a form is open, leaving the page asks first; in a skill the skill is not saved until then either.',
          'Keyboard and screen reader: a script is an article named by the script. "Show schemas and code" is a button with aria-expanded. The actions are "Edit: {name}" and "Delete: {name}". "What it does" is a radio group; Tab leaves the code and schema fields. Enter in a line field finishes the script, it does not save the skill. "Saved" is announced politely, the form’s error is an alert.',
        ].join('\n\n'),
      },
    },
  },
});

export const OnTheCard = meta.story();

export const ReadOnly = meta.story({
  render: () => (
    <LibraryParts>
      <AgentScripts scripts={SCRIPTS} />
    </LibraryParts>
  ),
});

export const Empty = meta.story({ render: () => <Card initial={[]} /> });

export const Editing = meta.story({ tags: ['!autodocs'], play: edit });

export const NewScript = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(await button(text('library.scripts.add')));
  },
});

export const FieldErrors = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await edit(context);

    const schema = await screen.findByRole('textbox', {
      name: text('library.scripts.fields.inputSchema'),
    });

    await context.userEvent.clear(schema);
    await context.userEvent.type(schema, 'not json');
    await context.userEvent.click(await button(text('library.scripts.save')));
  },
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  render: () => <Card save={() => new Promise(() => undefined)} />,
  play: async (context) => {
    await edit(context);
    await context.userEvent.click(await button(text('library.scripts.save')));
  },
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <Card save={() => Promise.reject(new Error('The server is unavailable'))} />
  ),
  play: async (context) => {
    await edit(context);
    await context.userEvent.click(await button(text('library.scripts.save')));
  },
});

export const DeleteConfirmation = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(
      await button(
        text('library.scripts.deleteNamed', {
          name: 'count_errors_by_service',
        }),
      ),
    );
  },
});

export const InASkill = meta.story({ render: () => <InSkill /> });

export const InASkillEmpty = meta.story({
  render: () => (
    <LibraryParts>
      <SkillScripts
        scripts={[]}
        onChange={() => undefined}
        onFormOpen={() => undefined}
      />
    </LibraryParts>
  ),
});

export const InASkillAtTheLimit = meta.story({
  render: () => (
    <LibraryParts>
      <SkillScripts
        scripts={Array.from({ length: 10 }, (_, index) => ({
          ...SKILL_CONTENT.scripts[0]!,
          name: `script_${index + 1}`,
        }))}
        onChange={() => undefined}
        onFormOpen={() => undefined}
      />
    </LibraryParts>
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Card initial={[asScript(SKILL_CONTENT.scripts[0]!)]} />,
});

import preview from '#.storybook/preview';
import type { ReactNode } from 'react';

import type { RunOrigin } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import {
  RecordLabel,
  RecordLabelRest,
  RecordSource,
} from '@ui/features/library/record-label';
import { BORIS } from '../testing/people';

import {
  AGENT,
  libraryHandler,
  LibraryParts,
  MY_PLUGIN,
  NO_MODEL_AGENT,
  OTHER_PLUGIN,
  PLUGIN_AGENT,
  SHARED_AGENT,
  SKILL,
  SYSTEM_AGENT,
} from './data';

const origin = (recordId: string, name: string): RunOrigin => ({
  recordId,
  kind: 'agent',
  name,
  builtinKey: null,
  author: null,
  version: 2,
  subagent: null,
});

const Rows = ({ children }: { children: ReactNode }) => (
  <LibraryParts width="max-w-120">{children}</LibraryParts>
);

const SOURCES = [
  AGENT,
  PLUGIN_AGENT,
  SHARED_AGENT,
  SYSTEM_AGENT,
  MY_PLUGIN,
  OTHER_PLUGIN,
];

const meta = preview.meta({
  title: 'Blocks/Library/Record label',
  component: RecordLabel,
  args: { variant: 'row', summary: AGENT },
  parameters: {
    docs: {
      description: {
        component: [
          'Whose record this is: its name and its source in plain words. It stands wherever a record of the library or its run shows, so a record of one’s own is told from a namesake of a plugin, a built-in or a system one. No source where it is plain from the place: the group "Mine", the header of one’s own editor. A version only where the number explains the behaviour. The word "record" never stands in the label.',
          'Text: the name is not translated or quoted, it is cut at the end to one line and whole in the hint. The source, the marks and the version are never cut; they wrap whole.',
          'Keyboard and screen reader: the label reads as one phrase, such as "{name}, your agent", "{name}, plugin {plugin}", "{name}, open to you, by {author}", "{name}, built-in". The link’s name is the record’s name alone. Marks take no focus and say their state in words. A chip is a group named by the record or the action, with the button "Remove: {name}".',
          'Chip: Enter or Space on "✕" removes it and moves focus to the field next to it; Backspace in the empty message field removes the chip there, Esc does not; chips of "Can start" in the editor are not removed by Backspace. A sent chip has no "✕" and is not pressed. The action "Create and test an agent" is a chip too, in the same place and without a hint; an action and a record replace each other. Both are shown in [the message field](?path=/docs/blocks-chat-composer-seeded-composer--docs) and in [the user’s message](?path=/docs/blocks-chat-messages-user-message--docs).',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
});

export const Sources = meta.story({
  render: () => (
    <Rows>
      {SOURCES.map((record) => (
        <RecordLabel
          key={record.id}
          variant="row"
          summary={record}
          href={`/library/${record.id}`}
        />
      ))}
    </Rows>
  ),
});

export const Card = meta.story({
  render: () => (
    <Rows>
      {SOURCES.map((record) => (
        <RecordLabel
          key={record.id}
          variant="card"
          summary={record}
          showVersion={record.kind === 'plugin'}
        />
      ))}
    </Rows>
  ),
});

export const UnderATitle = meta.story({
  render: () => (
    <Rows>
      <RecordLabel
        variant="under"
        origin={origin(AGENT.id, AGENT.name)}
        href={`/library/${AGENT.id}`}
        showVersion
      />
      <RecordLabel variant="under" summary={PLUGIN_AGENT} />
    </Rows>
  ),
});

export const Unavailable = meta.story({
  render: () => (
    <Rows>
      <RecordLabel
        variant="row"
        origin={{
          ...origin(fixtureId(99), 'Removed agent'),
          author: BORIS,
        }}
        href="/library/99"
      />
    </Rows>
  ),
});

export const Chips = meta.story({
  render: () => (
    <Rows>
      <div className="flex flex-wrap gap-2">
        {[AGENT, SKILL, PLUGIN_AGENT].map((record) => (
          <RecordLabel
            key={record.id}
            variant="chip"
            chip={{ id: record.id, kind: record.kind, name: record.name }}
            onRemove={() => undefined}
          />
        ))}
      </div>
    </Rows>
  ),
});

export const RestAndSource = meta.story({
  render: () => (
    <Rows>
      <RecordLabelRest summary={SHARED_AGENT} showSource />
      <RecordSource summary={SHARED_AGENT} />
    </Rows>
  ),
});

export const LongName = meta.story({
  render: () => (
    <LibraryParts width="max-w-80">
      <RecordLabel variant="row" summary={NO_MODEL_AGENT} />
    </LibraryParts>
  ),
});

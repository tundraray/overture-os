import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import type { MessageMention } from '@overture-os/client';
import { fixtureId } from '@overture-os/contracts/testing';

import { FieldPill, MessagePillsView } from '@ui/elements/mention-pill';

const MENTIONS: MessageMention[] = [
  {
    ref: { kind: 'conversation', id: fixtureId(1) },
    title: 'Payment outage',
    unavailable: false,
  },
  {
    ref: { kind: 'document', id: '2', threadId: fixtureId(1) },
    title: 'Incident report with a very long name that does not fit the pill',
    unavailable: false,
  },
  {
    ref: { kind: 'task', id: fixtureId(3) },
    title: 'Raise the timeout',
    unavailable: true,
  },
  {
    ref: { kind: 'conversation', id: null },
    title: null,
    unavailable: true,
  },
];

const meta = preview.meta({
  title: 'Blocks/Chat messages/Mention pill',
  parameters: {
    docs: {
      description: {
        component:
          'A mentioned conversation, document or task. On a sent message the pill links to it; an unavailable one is a dashed pill that leads nowhere and says so to a screen reader. In the field only its "✕" acts.',
      },
    },
  },
});

export const OnMessage = meta.story({
  render: () => (
    <MessagePillsView
      mentions={MENTIONS}
      link={(_ref, _name, props) => <a href="/chat/t1" {...props} />}
    />
  ),
});

export const InField = meta.story({
  render: () => (
    <div className="flex flex-wrap gap-2">
      <FieldPill
        pill={{
          ref: { kind: 'conversation', id: fixtureId(1) },
          title: 'Payment outage',
        }}
        onRemove={fn()}
      />
      <FieldPill
        pill={{ ref: { kind: 'task', id: fixtureId(3) }, title: null }}
        onRemove={fn()}
      />
    </div>
  ),
});

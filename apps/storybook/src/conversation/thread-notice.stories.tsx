import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { DeletedNotice, ThreadNotice } from '@ui/shared/thread-notice';
import { InShell } from '../environments';

const meta = preview.meta({
  title: 'Blocks/Chat notices/Thread notice',
  parameters: {
    docs: {
      description: {
        component: [
          'The screen in the place of something that cannot be shown: a chat, a record, a task, a project, an app, a document.',
          '',
          '- A foreign, deleted and missing thing read the same and name nothing of it.',
          '- "Try again" only for a failed read; a chat that was not found offers to copy the text typed in its field.',
          '- Focus goes to the heading. A chat deleted elsewhere shows a notice in the feed instead: the reason is an alert, once, and "New chat" takes focus when it was in the field.',
        ].join('\n'),
      },
    },
  },
});

export const NotFound = meta.story({
  render: () => (
    <InShell>
      <ThreadNotice variant="not-found" typedIn="new" onNewChat={fn()} />
    </InShell>
  ),
});

export const LoadFailed = meta.story({
  render: () => (
    <ThreadNotice variant="load-error" onRetry={fn()} onNewChat={fn()} />
  ),
});

export const NoAccess = meta.story({
  render: () => <ThreadNotice variant="no-access" />,
});

export const RecordNotFound = meta.story({
  render: () => <ThreadNotice variant="record-not-found" section="users" />,
});

export const LibraryNotFound = meta.story({
  render: () => <ThreadNotice variant="library-not-found" />,
});

export const Deleted = meta.story({
  render: () => (
    <InShell>
      <DeletedNotice />
    </InShell>
  ),
});

export const Narrow = meta.story({
  render: () => (
    <ThreadNotice variant="load-error" onRetry={fn()} onNewChat={fn()} />
  ),
  globals: { viewport: { value: 'mobile2' } },
});

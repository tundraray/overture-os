import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { FIXTURE_TIME, fixtureId } from '@overture-os/contracts/testing';

import { recordDetail } from '@/test/fixtures';
import { FocusSchema } from '@ui/features/shell/workspace/schema-panel';
import { InShell } from '../environments';
import { uses } from '../handlers';

const ID = fixtureId(61);
const record = recordDetail({ id: ID, name: 'Log analysis' });

const meta = preview.meta({
  title: 'Blocks/Generated apps/Schema panel',
  component: FocusSchema,
  args: { focus: { recordId: ID, action: 'read', at: FIXTURE_TIME } },
  decorators: [
    (Story) => (
      <InShell>
        <div className="w-96 p-3">
          <Story />
        </div>
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          '"Diagram" of the side panel: the record of the library the conversation works on, drawn as it is now. Without one it says what will appear here; a record that was read before and then deleted or closed to the user says it is not there; other failed reads offer "Try again".',
      },
    },
  },
  ...uses(http.get('/api/library/:id', () => HttpResponse.json(record))),
});

export const Record = meta.story();

export const NothingInFocus = meta.story({ args: { focus: null } });

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/library/:id', () => delay('infinite'))),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/library/:id', () => new HttpResponse(null, { status: 500 })),
  ),
});

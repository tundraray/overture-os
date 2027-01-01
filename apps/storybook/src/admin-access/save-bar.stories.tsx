import preview from '#.storybook/preview';

import { ApiRequestError } from '@overture-os/client';

import { SaveBar } from '@/features/admin/levels/save-bar';
import { PageContainer } from '@ui/elements/page-container';
import { ShellServicesProvider } from '@ui/testing/shell-services';

const meta = preview.meta({
  title: 'Blocks/Admin panel/Save bar',
  component: SaveBar,
  args: {
    unit: 'servers',
    changedCount: 2,
    status: 'idle',
    error: null,
    onDiscard: () => undefined,
    onSave: () => Promise.resolve(),
  },
  // The bar is drawn into the bottom of the page column.
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="h-40">
          <PageContainer variant="wide">
            <Story />
          </PageContainer>
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The panel at the bottom of the access editor; it keeps its height. It counts changed rows. With nothing to save both buttons stay in the Tab order and are unavailable. The count is announced politely a second after the last change, "Saved" politely, a refusal as an alert above the panel that takes focus.',
      },
    },
  },
});

export const Changed = meta.story({});

export const NoChanges = meta.story({ args: { changedCount: 0 } });

export const Roles = meta.story({ args: { unit: 'roles' } });

export const Saving = meta.story({ args: { status: 'saving' } });

export const Saved = meta.story({
  args: { changedCount: 0, status: 'saved' },
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  args: { status: 'failed', error: new Error('refused') },
});

export const Offline = meta.story({
  tags: ['!autodocs'],
  args: {
    status: 'failed',
    error: new ApiRequestError({
      kind: 'network',
      method: 'PUT',
      path: '/api/admin/roles',
    }),
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});

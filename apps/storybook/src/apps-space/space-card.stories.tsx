import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { fn, screen } from 'storybook/test';

import { CardGrid } from '@ui/features/library/record-card';
import { SpaceCard } from '@ui/features/space/space-card';
import { InShell } from '../environments';
import { text } from '../testing/play';

import { appSummary, DASHBOARD } from './data';
import {
  APP_ITEM,
  DOCUMENT,
  FILE,
  IMAGE_ITEM,
  imageContent,
  SHARED,
} from './space';

const meta = preview.meta({
  title: 'Blocks/Space/Space card',
  component: SpaceCard,
  args: { item: DOCUMENT, onDeleted: fn() },
  render: (args) => (
    <InShell path="/space">
      <div className="max-w-96">
        <CardGrid>
          <SpaceCard {...args} />
        </CardGrid>
      </div>
    </InShell>
  ),
  parameters: {
    docs: {
      description: {
        component: [
          'One item of “Space”: its kind’s icon, the name as the link to its page, then the time; on another’s item the owner’s name, and for a document what the viewer may do, stand before the time. A picture shows whole above the card. The kind is shown by the icon and said in words only to a screen reader.',
          '“⋯” holds “Open” and what the viewer may do: the owner of a document or a file also goes to its conversation while there is one, shares, downloads and deletes; the owner of an app refines it in chat, shares and deletes; a recipient downloads.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      imageContent,
      http.get('/api/library', () => HttpResponse.json([appSummary()])),
      http.get('/api/library/:id', () =>
        HttpResponse.json({
          ...appSummary(),
          content: { program: DASHBOARD, functions: [], actions: [] },
        }),
      ),
    );
  },
});

export const Document = meta.story();

export const Report = meta.story({ args: { item: SHARED[0] } });

export const File = meta.story({ args: { item: FILE } });

export const Image = meta.story({ args: { item: IMAGE_ITEM } });

export const App = meta.story({ args: { item: APP_ITEM } });

export const SharedFile = meta.story({ args: { item: SHARED[1] } });

export const SharedApp = meta.story({ args: { item: SHARED[2] } });

export const LongText = meta.story({
  args: {
    item: {
      ...DOCUMENT,
      title:
        'Review of every payment incident of the quarter, their causes and what each team does about them',
      description:
        'Five incidents of the week and their causes, the services that failed, what the customers saw and the fixes that are planned. '.repeat(
          3,
        ),
    },
  },
});

export const OwnerMenu = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('library.row.actions', { name: DOCUMENT.title }),
      }),
    );

    await screen.findByRole('menu');
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});

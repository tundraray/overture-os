import preview from '#.storybook/preview';
import { delay, http, HttpResponse, type RequestHandler } from 'msw';
import { screen } from 'storybook/test';

import { fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { adminUserPage, adminUserSummary, roleSummary } from '@/test/fixtures';
import { ShareRecordDialog } from '@ui/features/library/share-dialog';
import { signedIn, uses } from '../handlers';
import { BORIS } from '../testing/people';
import { text } from '../testing/play';

import { AGENT, detailOf, libraryHandler, LibraryParts } from './data';

const RECORD = detailOf({
  ...AGENT,
  audience: {
    everyone: false,
    roles: [{ id: fixtureId(80), name: 'On-call engineers', member: true }],
    users: [BORIS],
  },
});

const ONLY_ME = detailOf(AGENT);

const people = http.get('/api/admin/users', () =>
  HttpResponse.json(
    adminUserPage([
      adminUserSummary({
        id: fixtureId(81),
        name: 'Carla Diaz',
        email: 'carla@corp.example',
      }),
    ]),
  ),
);

const roles = http.get('/api/admin/roles', () =>
  HttpResponse.json([
    roleSummary({ id: fixtureId(82), name: 'Carrier support' }),
  ]),
);

const admin = signedIn({ isAdmin: true });

const dialogReads = (...handlers: RequestHandler[]) =>
  uses(...handlers, roles, people, libraryHandler());

const search = async ({
  userEvent,
}: {
  userEvent: { type: (element: Element, text: string) => Promise<void> };
}) => {
  await userEvent.type(await screen.findByRole('combobox'), 'ca');
};

const meta = preview.meta({
  title: 'Blocks/Library dialogs/Share dialog',
  component: ShareRecordDialog,
  args: {
    record: RECORD,
    open: true,
    onOpenChange: () => undefined,
    onSaved: () => undefined,
  },
  decorators: [
    (Story) => (
      <LibraryParts>
        <div className="min-h-128">
          <Story />
        </div>
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'The dialog "Who can see it" of a record one may share: who holds it, a search to add people and roles, and what follows from sharing, including what goes to outside systems. An item of "Space" has the same form with an access level per holder. An administrator adds people and roles, "All users" among them; anyone else adds and removes people only, by name or email, and a role the administrator chose is shown without "✕". "Save" is unavailable until the circle changes.',
          'Keyboard and screen reader: the dialog is named by its title and focus is on the search at open. The holders are a list "Who can see it"; an option’s name says whether it is a role or a user; a holder’s button is "Remove: {name}, {role or user}"; a level is chosen in "Access level: {name}" with its hint as the description, and Tab goes to the level, then to "✕". The consequence and the note on outside data describe the dialog’s content. Esc or "Cancel" closes without changes; a refusal is an alert inside the dialog. After a save focus returns to the button that opened it and a notice names the new circle.',
        ].join('\n\n'),
      },
    },
  },
  ...dialogReads(),
});

export const Holders = meta.story();

export const OnlyYou = meta.story({
  tags: ['!autodocs'],
  args: { record: ONLY_ME },
});

export const SearchResults = meta.story({
  tags: ['!autodocs'],
  play: search,
});

export const AsAdministrator = meta.story({
  tags: ['!autodocs'],
  ...dialogReads(admin),
  play: search,
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  ...dialogReads(
    http.get('/api/admin/users', () =>
      apiError(500, 'INTERNAL', 'Database is unavailable'),
    ),
  ),
  play: search,
});

export const Searching = meta.story({
  tags: ['!autodocs'],
  ...dialogReads(
    http.get('/api/admin/users', async () => {
      await delay('infinite');
      return HttpResponse.json(adminUserPage([]));
    }),
  ),
  play: search,
});

export const SaveRefused = meta.story({
  tags: ['!autodocs'],
  ...dialogReads(
    http.put(`/api/library/${AGENT.id}/audience`, () =>
      apiError(500, 'INTERNAL', 'Database is unavailable'),
    ),
  ),
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('library.share.remove', {
          name: BORIS.name,
          holder: 'user',
        }),
      }),
    );

    await userEvent.click(
      await screen.findByRole('button', { name: text('library.share.save') }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});

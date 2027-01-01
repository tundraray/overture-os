import preview from '#.storybook/preview';
import { http } from 'msw';

import { apiError } from '@/test/api-error';
import { text } from '../testing/play';

import { APP, appRecord, records, REVIEWS, Screen } from './data';

const LIST = [
  'root = App("Reviews", [list])',
  'reviews = Query("store_list", {collection: "reviews"}, [])',
  'close = Mutation("store_update", {collection: "reviews", data: {done: true}})',
  'remove = Mutation("store_delete", {collection: "reviews"})',
  'list = RecordList("reviews", reviews, ["service", "title"], "done", [{label: "Resolve", action: Action([@Run(close)])}, {label: "Delete", action: Action([@Run(remove)])}])',
].join('\n');

const meta = preview.meta({
  title: 'Blocks/Space/Record list',
  component: Screen,
  args: { record: appRecord(LIST) },
  parameters: {
    docs: {
      description: {
        component: [
          'The records of a collection of the app’s store as rows: a check mark if the program gave one, the columns joined by “ · ” on one line, the row buttons. The first non-empty column is the record’s name, from which the mark and the buttons are named; when every cell is empty it is “Record {id}”. A cut line is whole in the hint.',
          'A toggle and a row button write at once; “Delete” asks first. A failed write is a line under its row and the mark returns to its place. The list is a `list`, a row a `listitem`.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...records());
  },
});

export const Rows = meta.story();

export const EmptyCells = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...records([{ ...REVIEWS[0], service: '', title: null }]));
  },
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...records([]));
  },
});

export const WriteFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.patch(`/api/apps/${APP}/collections/reviews/:id`, () =>
        apiError(404, 'APP_RECORD_NOT_FOUND', 'Record not found'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('checkbox', { name: 'search' }),
    );
  },
});

export const DeleteQuestion = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('apps.control.deleteRow', { row: 'search' }),
      }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});

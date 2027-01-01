import preview from '#.storybook/preview';

import { Button } from '@ui/elements/button';
import { pageColumn } from '@ui/elements/page-column';
import {
  ListWithRecord,
  PageContainer,
  PageFooter,
} from '@ui/elements/page-container';

const paragraphs = (count: number) =>
  Array.from({ length: count }, (_, index) => (
    <p key={index} className="text-ui">
      Paragraph {index + 1}. The text of the screen stands in the one column of
      the page, and the column scrolls as a whole.
    </p>
  ));

const meta = preview.meta({
  title: 'Components/Page layout/Page container',
  component: PageContainer,
  args: { variant: 'narrow', children: paragraphs(4) },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The column of every screen but the feed. A screen chooses a variant and sets no width, side padding or gap under the header of its own, so the edge of the text does not jump between screens.

**Variants**
- Narrow: a conversation, a project's page, an account, a record's form or page, a document without a comments column.
- Wide: the lists (projects, tasks, library, notifications), Space, a file, picture or document with comments, and the whole admin panel.
- List and record: a list whose records are opened one after another, such as tasks. The list keeps its scroll; in a card narrower than 768 px the record covers it and offers "back".

**Rules**
- The title stands in the header, not in the column; the screen's actions stand in the header too.
- The column scrolls as a whole, not its blocks. A bottom panel, such as a form's save row, stays at the bottom.
- A loading screen keeps the column, so the content replaces the skeleton without moving.

**Accessibility**
- The column is inside \`main\`; the fade under the header is decorative and hidden.
- With focus inside, the column scrolls with the arrows and Page Up / Page Down.
- At 200 % zoom the column takes the whole card and the page does not scroll sideways.
- In list and record the list is a region named by its title.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="h-96">
        <Story />
      </div>
    ),
  ],
});

export const Narrow = meta.story();

export const Wide = meta.story({ args: { variant: 'wide' } });

export const Scrolling = meta.story({ args: { children: paragraphs(30) } });

export const WithFooter = meta.story({
  args: {
    children: (
      <>
        {paragraphs(12)}
        <PageFooter>
          <div className="flex justify-end gap-2 py-3">
            <Button variant="outline">Cancel</Button>
            <Button>Save</Button>
          </div>
        </PageFooter>
      </>
    ),
  },
});

export const ListAndRecord = meta.story({
  render: () => (
    <ListWithRecord
      list={
        <section aria-label="Tasks" className="flex flex-col gap-3">
          {paragraphs(8)}
        </section>
      }
      record={{ id: 'task', content: paragraphs(3) }}
    />
  ),
});

export const ColumnAlone = meta.story({
  render: () => (
    <div className={pageColumn('narrow')}>
      <p className="bg-muted text-ui">
        `pageColumn` — the same column for a part that brings its own scroller.
      </p>
    </div>
  ),
});

export const NarrowScreen = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});

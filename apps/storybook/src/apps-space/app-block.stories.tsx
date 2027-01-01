import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { apiError } from '@/test/api-error';

import {
  APP,
  appRecord,
  code,
  codeFailed,
  lines,
  othersRecord,
  Screen,
} from './data';

/** One block with data; `Refresh` reads it again. */
const BLOCK = lines(
  'root = App("Errors", [table, refresh])',
  'errors = Query("errorsTable", {}, {rows: []})',
  'table = Table(["Service", "Errors"], errors.rows)',
  'refresh = Button("Refresh", Action([@Run(errors)]))',
);

const IN_GROUP = lines(
  'root = App("Errors", [day])',
  'errors = Query("errorsTable", {}, {rows: []})',
  'table = Table(["Service", "Errors"], errors.rows)',
  'day = Section("Errors 5xx in a day", [table])',
);

const tool = (name: string) =>
  lines(
    'root = App("Errors", [count])',
    `errors = Query("mcp__sentry__${name}", {}, {total: "0"})`,
    'count = Metrics([{label: "Total", value: errors.total}])',
  );

const ROWS = {
  rows: [
    ['payments', '340'],
    ['search', '12'],
    ['checkout', '4'],
  ],
};

const refused = (name: string, reason: 'no_access' | 'not_read_only') =>
  http.post(`/api/apps/${APP}/tools/mcp__sentry__${name}`, () =>
    apiError(403, 'MCP_APP_REFUSED', 'Refused', {
      reason,
      tool: `mcp__sentry__${name}`,
    }),
  );

const meta = preview.meta({
  title: 'Blocks/Generated apps/App block',
  component: Screen,
  args: { record: appRecord(BLOCK) },
  parameters: {
    docs: {
      description: {
        component: [
          'The place of one block with data on an app’s screen: figures, a table, a chart or a list of the app’s records, whose data a query reads at opening. The block says what is with its data: loading, there, empty, not given by rights, not finished in its time or memory, or failed. So a refusal never looks like empty data, and one failed source does not take the other blocks down. A `present` report is not drawn at all on a failure, and the widget of an MCP server states one page, not a block.',
          '**States.** “Try again” exists only after a limit or an error: a refusal would not change. “Fix in chat” follows it, only for the owner and only for causes a change of the app can fix; a refusal of a changing tool has it alone, and without a button there is no row. After a filter or a write the previous data stays under an indicator and the new one arrives in one frame; a refresh on an interval shows no indicator and no animation, and its failure turns the block into the error state.',
          '**Text.** The reason of an error is the tool’s or the function’s own text, not translated; the name of a tool is the name the server gave. A reason is cut at two lines and “Details” opens it in place.',
          '**Accessibility.** The block is a `group` named by its title. While it loads or reloads it is `aria-busy`. The states at opening are not announced, they are read in place; the outcome of “Try again” is announced politely with the text of the new state, and a refresh on an interval is silent. “Details” is `details`/`summary` with visible focus. Icon and words name the state together: a refusal and an empty answer differ in words, not only in the icon.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(code('errorsTable', ROWS));
  },
});

export const Data = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(code('errorsTable', 'never'));
  },
});

export const Reloading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    let reads = 0;

    msw.use(
      http.post(`/api/apps/${APP}/code/errorsTable`, async () => {
        reads += 1;
        if (reads > 1) await delay('infinite');

        return HttpResponse.json({ value: ROWS });
      }),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText('payments');
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh' }));
  },
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(code('errorsTable', { rows: [] }));
  },
});

export const RefusedNoAccess = meta.story({
  tags: ['!autodocs'],
  args: { record: appRecord(tool('search_issues')) },
  beforeEach: ({ msw }) => {
    msw.use(refused('search_issues', 'no_access'));
  },
});

export const RefusedChangingTool = meta.story({
  tags: ['!autodocs'],
  args: { record: appRecord(tool('resolve_issue')) },
  beforeEach: ({ msw }) => {
    msw.use(refused('resolve_issue', 'not_read_only'));
  },
});

export const TimeLimit = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(codeFailed('errorsTable', 'timeout'));
  },
});

export const MemoryLimit = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(codeFailed('errorsTable', 'memory'));
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      codeFailed(
        'errorsTable',
        'exception',
        'TypeError: cannot read properties of undefined (reading "rows")',
      ),
    );
  },
});

export const FailedWithLongReason = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      codeFailed(
        'errorsTable',
        'exception',
        'The logs service answered with an error for the period you asked for. '.repeat(
          6,
        ),
      ),
    );
  },
});

export const FailedForColleague = meta.story({
  tags: ['!autodocs'],
  args: { record: othersRecord(BLOCK, true) },
  beforeEach: ({ msw }) => {
    msw.use(codeFailed('errorsTable', 'exception', 'x is undefined'));
  },
});

export const InGroup = meta.story({
  tags: ['!autodocs'],
  args: { record: appRecord(IN_GROUP) },
  beforeEach: ({ msw }) => {
    msw.use(codeFailed('errorsTable', 'exception', 'x is undefined'));
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});

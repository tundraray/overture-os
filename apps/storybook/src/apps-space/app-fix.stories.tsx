import preview from '#.storybook/preview';

import { appRecord, codeFailed, Screen } from './data';

const PROGRAM = [
  'root = App("Errors", [count, recount, broken])',
  'errors = Query("errorsByService", {}, {total: "0"})',
  'count = Metrics([{label: "Total", value: errors.total}])',
  'run = Mutation("recount", {})',
  'recount = Button("Recount", Action([@Run(run)]))',
  'broken = Gauge("Load", 4)',
].join('\n');

const meta = preview.meta({
  title: 'Blocks/Generated apps/App fix',
  component: Screen,
  args: { record: appRecord(PROGRAM) },
  parameters: {
    docs: {
      description: {
        component:
          '“Fix in chat” of an app: offered only to the owner and only where a change of the app can help, such as a failed function or a block that was not drawn, not a missing right, account, server or network. It puts a message about the app, the place in the program and the error, quoted and cut at 1000 characters, into the message field; nothing is sent.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      codeFailed('errorsByService', 'exception', 'x is undefined'),
      codeFailed('recount', 'exception', 'x is undefined'),
    );
  },
});

export const OnBlockButtonAndMissing = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Recount' }),
    );
  },
});

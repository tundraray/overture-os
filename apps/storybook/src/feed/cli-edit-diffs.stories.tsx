import preview from '#.storybook/preview';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { toolCall, turnOf } from '../testing/turns';

import { cliView, onComputer } from './cli';

const DIFF = `@@ -1,3 +1,3 @@
 import { gateway } from './gateway';
-export const TIMEOUT_MS = 30_000;
+export const TIMEOUT_MS = 45_000;
 export const RETRIES = 3;`;

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI edit diffs',
  component: Conversation,
  args: { threadId: 't1' },
  decorators: [onComputer()],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The comparisons of the files an edit of the CLI changed, added or deleted, inside its row.',
      },
    },
  },
  ...reads(
    cliView(
      turnOf([
        [
          toolCall('c1', 'cli_edit', {
            files: [
              {
                path: 'src/checkout/timeout.ts',
                change: 'update',
                diff: DIFF,
              },
              { path: 'src/checkout/old-timeout.ts', change: 'delete' },
            ],
          }),
          {},
        ],
      ]),
    ),
  ),
  play: press('[data-slot="tool-fallback-trigger"]'),
});

export const Edit = meta.story();

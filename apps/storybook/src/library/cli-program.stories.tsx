import preview from '#.storybook/preview';

import type { CliState } from '@overture-os/contracts';

import { CliProgram } from '@ui/features/library/cli-program';
import { cliOnComputer } from '@ui/testing/computer';
import { Platform } from '../environments';

import { LibraryParts } from './data';

const inDesktop = (state: CliState) => () => (
  <Platform cliOnComputer={cliOnComputer(state)}>
    <LibraryParts>
      <CliProgram executor="claude_code" />
    </LibraryParts>
  </Platform>
);

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI program',
  component: CliProgram,
  args: { executor: 'claude_code' },
  parameters: {
    docs: {
      description: {
        component:
          'The part of a command-line plugin’s page about the program itself: its state and the one step that makes it ready. In the browser it says the check is done in Overture Desktop. The state is a status that is announced; "Check again" keeps the focus while the check runs.',
      },
    },
  },
});

export const InTheBrowser = meta.story();

export const Checking = meta.story({
  render: inDesktop({ status: 'checking' }),
});

export const Ready = meta.story({
  render: inDesktop({
    status: 'ready',
    version: '2.1.0',
    account: 'anna.smith@example.com',
    models: [],
  }),
});

export const NotInstalled = meta.story({
  render: inDesktop({ status: 'missing' }),
});

export const SignInNeeded = meta.story({
  render: inDesktop({ status: 'sign_in', version: '2.1.0' }),
});

export const TooOld = meta.story({
  render: inDesktop({
    status: 'older',
    version: '1.0.0',
    supported: '2.0.0',
  }),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: inDesktop({ status: 'sign_in', version: '2.1.0' }),
});

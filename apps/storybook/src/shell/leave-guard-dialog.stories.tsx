import preview from '#.storybook/preview';
import { useEffect } from 'react';

import { LeaveGuardDialog } from '@ui/features/shell/leave-guard-dialog';
import { useShellServices } from '@ui/lib/shell';
import type { LeaveSubject } from '@ui/lib/shell/leave-guard';
import { InShell } from '../environments';

/** Holds an unsaved change and tries to leave it. */
function Leaving({ subject }: { subject: LeaveSubject }) {
  const { leaveGuard } = useShellServices();

  useEffect(() => {
    leaveGuard.hold('story', subject);
    void leaveGuard.confirmLeave();
  }, [leaveGuard, subject]);

  return <LeaveGuardDialog />;
}

const meta = preview.meta({
  title: 'Blocks/App shell/Leave guard dialog',
  component: LeaveGuardDialog,
  decorators: [
    (Story) => (
      <InShell>
        <Story />
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The one question before unsaved changes are left, whatever holds them.

- A record, an instruction and a document are named; access levels are counted.
- Focus starts on "Stay", and Esc answers the same.`,
      },
    },
  },
});

const asking = (subject: LeaveSubject) => () => <Leaving subject={subject} />;

export const Record = meta.story({
  render: asking({ kind: 'record', name: 'Log analysis' }),
});

export const UnnamedRecord = meta.story({
  render: asking({ kind: 'record', name: '' }),
});

export const AccessLevels = meta.story({
  render: asking({ kind: 'access', changes: 3 }),
});

export const Document = meta.story({
  render: asking({ kind: 'document', title: 'Incident report' }),
});

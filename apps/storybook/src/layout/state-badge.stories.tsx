import preview from '#.storybook/preview';

import { StateBadge, type StateBadgeState } from '@ui/elements/state-badge';

const STATES: [StateBadgeState, string][] = [
  ['ok', 'Connected'],
  ['action', 'Sign-in required'],
  ['closed', 'Denied'],
  ['failed', 'Not sent'],
  ['off', 'Disabled'],
  ['neutral', 'Set'],
  ['worse', 'Not solved'],
  ['info', 'Changed after launch'],
  ['warning', 'Costs the most'],
];

const meta = preview.meta({
  title: 'Components/Status/State badge',
  component: StateBadge,
  args: { state: 'ok', children: 'Connected' },
  parameters: {
    docs: {
      description: {
        component: `A short label next to a record: the state of a thing that is not an agent, or where it came from. The status of an agent is shown by Agent status, not by this badge.

**Variants**
- State: the state of a record, such as a connected account, an enabled server or a granted right. Icon and word in the state's colour.
- Source: the kind of a record, such as a local account, a built-in role, who sees an agent, or "new" and "changed" in a comparison. A bordered word without an icon.

**Which state**
- ok: good. action: the user has to do something. closed: denied by a ban. failed: an operation or a test did not pass. off: switched off or unavailable. neutral: neither good nor bad. worse: worse than before. info: a fact worth knowing. warning: take care.

**Text**
- One to three words, capitalised, without a full stop. A source label starts in lower case; a role keeps the name the administrator gave it.
- The badge is never truncated: a long source wraps to a second line.

**Accessibility**
- Text; the icon is decorative. The icon's shape and the word carry the state.
- Not interactive, not focusable, and it announces no change: the screen decides what to announce.`,
      },
    },
  },
});

export const Ok = meta.story();

export const AllStates = meta.story({
  render: () => (
    <div className="flex flex-col items-start gap-2">
      {STATES.map(([state, text]) => (
        <StateBadge key={state} state={state}>
          {text}
        </StateBadge>
      ))}
    </div>
  ),
});

export const Source = meta.story({
  render: () => (
    <div className="flex gap-2">
      <StateBadge variant="source">only you</StateBadge>
      <StateBadge variant="source">built-in</StateBadge>
      <StateBadge variant="source">local</StateBadge>
    </div>
  ),
});

export const LongSource = meta.story({
  render: () => (
    <div className="w-48">
      <StateBadge variant="source">
        Site reliability engineers, on-call managers and support leads
      </StateBadge>
    </div>
  ),
});

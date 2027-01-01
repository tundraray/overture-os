import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { useState, type ComponentProps } from 'react';
import { fn } from 'storybook/test';

import { apiError } from '@/test/api-error';
import {
  defaultTimeDraft,
  RULE_KINDS,
  TimeRuleField,
  TimeZoneField,
  type TimeDraft,
} from '@ui/features/tracker/time-rule-field';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { uses } from '../handlers';
import { onDay } from '../testing/hours-ago';

import { nextRunHandler } from './data';

const BASE: TimeDraft = {
  ...defaultTimeDraft(new Date()),
  kind: 'weekdays',
};

const draft = (overrides: Partial<TimeDraft> = {}): TimeDraft => ({
  ...BASE,
  ...overrides,
});

/** The server finds no run ahead of the time on screen. */
const passed = uses(
  http.post('/api/tracker/tasks/next-run', () =>
    apiError(400, 'TRACKER_TIME_INVALID', 'The time has passed', {
      reason: 'past',
    }),
  ),
);

function Demo({
  draft: initial,
  ...props
}: ComponentProps<typeof TimeRuleField>) {
  const [value, setValue] = useState(initial);
  return <TimeRuleField {...props} draft={value} onChange={setValue} />;
}

const meta = preview.meta({
  title: 'Blocks/Tasks/Schedule rule',
  component: Demo,
  args: {
    draft: draft(),
    onChange: fn(),
    kinds: ['now', ...RULE_KINDS],
    saved: null,
    error: null,
    disabled: false,
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-lg p-4">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `"When", "Until" and "Time zone" in the form of a task and of an activity. The next run shows at once, so a mistake in the rule is seen before saving, not in the morning when the report is missing. A saved rule is shown by the [time of the task](?path=/docs/blocks-tasks-tracker-fields--docs).

- "Now" stands first and is chosen for a new task. A task that exists and an activity have no "Now"; a saved task without a time starts with "No time", which stays in the list until saved.
- Switching kinds keeps what was typed for each.
- Time is typed as HH:MM, 24 hours, whatever the browser's language; "9:05", "905" and "0905" read as 09:05.
- The week starts on Monday; the days are short words. The last day of a repeating rule still has its run.
- The zone is the browser's for a new time and the rule's own for a saved one; the preview is counted in it. The form may keep the zone among its folded fields.
- A rule in one line: "Once: Nov 26, 09:00", "Every day at 09:00", "On weekdays at 09:00", "Mon, Wed, Fri at 09:00", "Every hour", "Every 3 hours", with " · until Jan 31" for a rule that ends. The short form, beside the time of the run, has no time of day.
- Where one moment is picked rather than a rule, only "Date" and "Time" stand in one row, with the browser's zone in a caption above.
- "Once" with a time gone, or a rule past its last day, shows "—" and is no error until the rule is changed.

Keyboard and screen readers:

- The kind is a select named "When": ↑ and ↓ move, Enter chooses, Esc closes without a change.
- The days are a group "Days of the week"; a day is a toggle with its full name and a pressed state.
- "Date", "Time", "Every, hours", "Until" and "Time zone" are labels of their fields; the zone is a combobox searched by zone and city, read with its offset.
- The preview is a status: a change is read after typing pauses, the same text is not read twice.
- An error is linked to its field and announced on an attempt to send; the form is not sent and focus goes to the first field with an error.`,
      },
    },
  },
  ...uses(nextRunHandler),
});

export const Weekdays = meta.story();

export const Now = meta.story({ args: { draft: draft({ kind: 'now' }) } });

export const NoTime = meta.story({
  args: { draft: draft({ kind: 'none' }), kinds: ['none', ...RULE_KINDS] },
});

export const Once = meta.story({ args: { draft: draft({ kind: 'once' }) } });

export const Daily = meta.story({ args: { draft: draft({ kind: 'daily' }) } });

export const EveryHours = meta.story({
  args: { draft: draft({ kind: 'every_hours' }) },
});

export const WithLastDay = meta.story({
  args: { draft: draft({ kind: 'daily', ends: true }) },
});

export const NoDays = meta.story({
  args: {
    draft: draft({ weekdays: { days: [], time: '09:00' } }),
    error: 'noDays',
  },
});

export const WrongTime = meta.story({
  args: {
    draft: draft({ kind: 'daily', daily: { time: '25:00' } }),
    error: 'time',
  },
});

export const WrongHours = meta.story({
  args: {
    draft: draft({ kind: 'every_hours', every_hours: { hours: '0' } }),
    error: 'hours',
  },
});

export const TimePassed = meta.story({
  tags: ['!autodocs'],
  args: {
    draft: draft({ kind: 'once', once: { date: '2026-01-12', time: '09:00' } }),
  },
  ...passed,
});

export const NoRunsBeforeLastDay = meta.story({
  tags: ['!autodocs'],
  ...passed,
  args: {
    draft: draft({ kind: 'daily', ends: true, endDate: '2026-01-12' }),
    error: 'noRuns',
  },
});

/** A saved rule whose runs are over: no error until the rule changes. */
export const NoMoreRuns = meta.story({
  tags: ['!autodocs'],
  ...passed,
  args: {
    draft: draft({ kind: 'once', once: { date: '2026-01-12', time: '09:00' } }),
    kinds: RULE_KINDS,
    saved: { nextRunAt: null },
  },
});

export const Saved = meta.story({
  args: { kinds: RULE_KINDS, saved: { nextRunAt: onDay(1) } },
});

export const Disabled = meta.story({
  args: { draft: draft({ ends: true }), disabled: true },
});

export const Zone = meta.story({
  render: () => (
    <TimeZoneField
      value="Europe/Moscow"
      onChange={fn()}
      error={undefined}
      disabled={false}
    />
  ),
});

export const ZoneUnknown = meta.story({
  render: () => (
    <TimeZoneField
      value="Europe/Moscow"
      onChange={fn()}
      error="This time zone doesn't work here — pick another one."
      disabled={false}
    />
  ),
});

export const PreviewPending = meta.story({
  tags: ['!autodocs'],
  ...uses(http.post('/api/tracker/tasks/next-run', () => delay('infinite'))),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});

import { nightlyReviewDue } from './nightly-review-due';

// The due rule of the nightly review (daily-learning design-core.md, KD-2; AC-01.2, AC-01.3, AC-02.5): switching
// on during the day does not start a review at once, a midnight missed while the server was down gives one review
// after it starts, and a second review of the same night is not due. Dates are local to the process, so the table
// holds in any time zone of the machine.

const at = (day: number, hour: number, minute = 0, second = 0) =>
  new Date(2026, 11, day, hour, minute, second);
const WEEK_AGO = new Date(2026, 10, 28, 0, 0, 3);

describe('the due rule of the nightly review', () => {
  it.each<[string, Parameters<typeof nightlyReviewDue>[0], boolean]>([
    [
      'switched off',
      {
        enabled: false,
        lastStartedAt: at(4, 0, 0, 3),
        settingsSavedAt: null,
        now: at(5, 0, 0, 5),
      },
      false,
    ],
    [
      'last review yesterday, just after midnight',
      {
        enabled: true,
        lastStartedAt: at(4, 0, 0, 3),
        settingsSavedAt: null,
        now: at(5, 0, 0, 5),
      },
      true,
    ],
    [
      'last review already tonight',
      {
        enabled: true,
        lastStartedAt: at(5, 0, 0, 3),
        settingsSavedAt: null,
        now: at(5, 0, 0, 5),
      },
      false,
    ],
    [
      'no review yet and the settings never saved',
      {
        enabled: true,
        lastStartedAt: null,
        settingsSavedAt: null,
        now: at(5, 10),
      },
      true,
    ],
    [
      'switched on today at 14:00, an hour later',
      {
        enabled: true,
        lastStartedAt: WEEK_AGO,
        settingsSavedAt: at(5, 14),
        now: at(5, 15),
      },
      false,
    ],
    [
      'switched on today at 14:00, the next midnight',
      {
        enabled: true,
        lastStartedAt: WEEK_AGO,
        settingsSavedAt: at(5, 14),
        now: at(6, 0, 0, 5),
      },
      true,
    ],
    [
      'the server was down at midnight',
      {
        enabled: true,
        lastStartedAt: at(3, 0, 0, 3),
        settingsSavedAt: null,
        now: at(5, 9),
      },
      true,
    ],
    [
      'exactly midnight, last review yesterday',
      {
        enabled: true,
        lastStartedAt: at(4, 0, 0, 3),
        settingsSavedAt: null,
        now: at(5, 0),
      },
      true,
    ],
  ])('%s', (_, input, due) => {
    expect(nightlyReviewDue(input)).toBe(due);
  });
});
